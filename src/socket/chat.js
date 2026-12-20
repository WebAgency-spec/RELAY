
const { randomUUID } = require('node:crypto');

const activeCalls = new Map();
const activeCallByUser = new Map();

module.exports = function registerChatHandlers(io, db, socket) {
    function acknowledge(callback, result) {
        if (typeof callback === 'function') {
            callback(result);
        }
    }

    async function initializeSocket() {
        try {
            const cookieHeader = socket.handshake.headers.cookie || '';

            const sessionCookie = cookieHeader
                .split(';')
                .map(part => part.trim())
                .find(part => part.startsWith('relay_session='));

            if (!sessionCookie) {
                socket.disconnect(true);
                return;
            }

            const sessionId = sessionCookie.slice('relay_session='.length);

            if (!/^[a-f0-9]{64}$/.test(sessionId)) {
                socket.disconnect(true);
                return;
            }

            const sessionResult = await db.query(
                `SELECT user_id
                 FROM sessions
                 WHERE id = $1 AND expires_at > NOW()`,
                [sessionId]
            );

            const userId = sessionResult.rows[0]?.user_id;

            if (!userId) {
                socket.disconnect(true);
                return;
            }

            socket.data.userId = userId;
            socket.join(`user:${userId}`);

            const conversations = await db.query(
                `SELECT conversation_id
                 FROM conversation_members
                 WHERE user_id = $1`,
                [userId]
            );

            for (const conversation of conversations.rows) {
                socket.join(`conversation:${conversation.conversation_id}`);
            }

            console.log(
                'Authenticated Relay socket:',
                socket.id,
                'User:',
                userId
            );

            registerEvents(userId);

        } catch (error) {
            console.error('Socket authentication failed:', error.message);
            socket.disconnect(true);
        }
    }

    function getCallForParticipant(callId, userId) {
        if (typeof callId !== 'string') return null;

        const call = activeCalls.get(callId);

        if (!call) return null;

        if (
            call.callerId !== userId &&
            call.recipientId !== userId
        ) {
            return null;
        }

        return call;
    }

    function endCall(call, event, reason) {
        if (!call || !activeCalls.has(call.callId)) return;

        activeCalls.delete(call.callId);
        activeCallByUser.delete(call.callerId);
        activeCallByUser.delete(call.recipientId);

        const finalStatus = reason === 'rejected' ? 'rejected'
            : (call.status === 'ringing' ? 'missed'
                : (reason === 'disconnected' ? 'dropped' : 'completed'));
        db.query(
            `UPDATE call_logs SET status = $2, ended_at = NOW(),
                duration_seconds = CASE WHEN answered_at IS NULL THEN 0
                ELSE GREATEST(0, FLOOR(EXTRACT(EPOCH FROM (NOW() - answered_at)))::INTEGER) END
             WHERE call_id = $1`,
            [call.callId, finalStatus]
        ).catch(error => console.error('Call history update failed:', error.message));

        io.to(`user:${call.callerId}`)
            .to(`user:${call.recipientId}`)
            .emit(event, {
                callId: call.callId,
                conversationId: call.conversationId,
                reason
            });
    }

    function registerEvents(userId) {

        // JOIN CONVERSATION
        socket.on('chat:join', async (payload, callback) => {
            try {
                const conversationId = payload?.conversationId;

                if (
                    !Number.isSafeInteger(conversationId) ||
                    conversationId < 1
                ) {
                    return acknowledge(callback, {
                        ok: false,
                        error: 'Invalid conversation.'
                    });
                }

                const membership = await db.query(
                    `SELECT 1
                     FROM conversation_members
                     WHERE conversation_id = $1 AND user_id = $2`,
                    [conversationId, userId]
                );

                if (membership.rows.length === 0) {
                    return acknowledge(callback, {
                        ok: false,
                        error: 'Conversation not found.'
                    });
                }

                socket.join(`conversation:${conversationId}`);

                return acknowledge(callback, { ok: true });

            } catch (error) {
                console.error('Chat join failed:', error.message);

                return acknowledge(callback, {
                    ok: false,
                    error: 'Could not join conversation.'
                });
            }
        });

        // SEND MESSAGE
        socket.on('chat:send', async (payload, callback) => {
            try {
                const conversationId = payload?.conversationId;

                const messageType = payload?.messageType === 'audio' ? 'audio' : 'text';
                const body = typeof payload?.body === 'string' ? payload.body.trim() : '';
                const mediaData = typeof payload?.mediaData === 'string' ? payload.mediaData : '';
                const mediaMime = typeof payload?.mediaMime === 'string' ? payload.mediaMime : '';
                let mediaBuffer = null;

                if (messageType === 'audio') {
                    const match = mediaData.match(/^data:(audio\/[a-zA-Z0-9.+-]+)(?:;[a-zA-Z0-9=.+-]+)*;base64,([A-Za-z0-9+/=]+)$/);
                    if (!match || !/^audio\//.test(mediaMime) || match[1] !== mediaMime || match[2].length > 1800000) {
                        return acknowledge(callback, { ok: false, error: 'Voice messages must be valid audio under 1.3 MB.' });
                    }
                    mediaBuffer = Buffer.from(match[2], 'base64');
                    if (!mediaBuffer.length || mediaBuffer.length > 1300000) {
                        return acknowledge(callback, { ok: false, error: 'Voice message is too large. Please record a shorter clip.' });
                    }
                } else if (!body || body.length > 4000) {
                    return acknowledge(callback, { ok: false, error: 'Messages must contain 1–4000 characters.' });
                }

                if (
                    !Number.isSafeInteger(conversationId) ||
                    conversationId < 1
                ) {
                    return acknowledge(callback, {
                        ok: false,
                        error: 'Invalid conversation.'
                    });
                }

                const membership = await db.query(
                    `SELECT 1
                     FROM conversation_members
                     WHERE conversation_id = $1 AND user_id = $2`,
                    [conversationId, userId]
                );

                if (membership.rows.length === 0) {
                    return acknowledge(callback, {
                        ok: false,
                        error: 'Conversation not found.'
                    });
                }

                const inserted = await db.query(
                    `INSERT INTO messages
                        (conversation_id, sender_id, body, message_type, media_data, media_mime)
                     VALUES ($1, $2, $3, $4, $5, $6)
                     RETURNING id`,
                    [conversationId, userId, messageType === 'audio' ? 'Voice message' : body, messageType, mediaBuffer, messageType === 'audio' ? mediaMime : null]
                );

                const messageResult = await db.query(
                    `SELECT
                        m.id,
                        m.conversation_id AS "conversationId",
                        m.sender_id AS "senderId",
                        u.display_name AS "senderName",
                        m.body,
                        m.message_type AS "messageType",
                        encode(m.media_data, 'base64') AS "mediaData",
                        m.media_mime AS "mediaMime",
                        m.created_at AS "createdAt"
                     FROM messages m
                     JOIN users u ON u.id = m.sender_id
                     WHERE m.id = $1`,
                    [inserted.rows[0].id]
                );

                const message = messageResult.rows[0];

                const members = await db.query(
                    `SELECT user_id
                     FROM conversation_members
                     WHERE conversation_id = $1`,
                    [conversationId]
                );

                for (const member of members.rows) {
                    io.to(`user:${member.user_id}`)
                        .emit('chat:message', message);
                }

                return acknowledge(callback, {
                    ok: true,
                    message
                });

            } catch (error) {
                console.error('Message save failed:', error.message);

                return acknowledge(callback, {
                    ok: false,
                    error: 'Could not save your message.'
                });
            }
        });

        // EDIT OWN TEXT MESSAGE
        socket.on('chat:edit', async (payload, callback) => {
            try {
                const messageId = Number(payload?.messageId);
                const body = typeof payload?.body === 'string' ? payload.body.trim() : '';
                if (!Number.isSafeInteger(messageId) || messageId < 1 || !body || body.length > 4000) {
                    return acknowledge(callback, { ok: false, error: 'Enter a message under 4000 characters.' });
                }

                const updated = await db.query(
                    `UPDATE messages m
                     SET body = $3, edited_at = NOW()
                     WHERE m.id = $1 AND m.sender_id = $2
                       AND m.message_type = 'text' AND m.deleted_at IS NULL
                       AND EXISTS (
                           SELECT 1 FROM conversation_members cm
                           WHERE cm.conversation_id = m.conversation_id AND cm.user_id = $2
                       )
                     RETURNING m.id, m.conversation_id AS "conversationId",
                               m.sender_id AS "senderId", m.body,
                               m.edited_at AS "editedAt", m.created_at AS "createdAt"`,
                    [messageId, userId, body]
                );
                if (!updated.rowCount) {
                    return acknowledge(callback, { ok: false, error: 'This message cannot be edited.' });
                }

                const message = updated.rows[0];
                const members = await db.query(
                    'SELECT user_id FROM conversation_members WHERE conversation_id = $1',
                    [message.conversationId]
                );
                for (const member of members.rows) {
                    io.to(`user:${member.user_id}`).emit('chat:message:updated', message);
                }
                return acknowledge(callback, { ok: true, message });
            } catch (error) {
                console.error('Message edit failed:', error.message);
                return acknowledge(callback, { ok: false, error: 'Could not edit this message.' });
            }
        });

        // SOFT-DELETE OWN MESSAGE FOR EVERYONE
        socket.on('chat:delete', async (payload, callback) => {
            try {
                const messageId = Number(payload?.messageId);
                if (!Number.isSafeInteger(messageId) || messageId < 1) {
                    return acknowledge(callback, { ok: false, error: 'Invalid message.' });
                }

                const deleted = await db.query(
                    `UPDATE messages m
                     SET body = 'This message was deleted',
                         message_type = 'deleted',
                         media_data = NULL,
                         media_mime = NULL,
                         duration_seconds = NULL,
                         deleted_at = NOW()
                     WHERE m.id = $1 AND m.sender_id = $2 AND m.deleted_at IS NULL
                       AND EXISTS (
                           SELECT 1 FROM conversation_members cm
                           WHERE cm.conversation_id = m.conversation_id AND cm.user_id = $2
                       )
                     RETURNING m.id, m.conversation_id AS "conversationId",
                               m.sender_id AS "senderId", m.body,
                               m.message_type AS "messageType", m.deleted_at AS "deletedAt"`,
                    [messageId, userId]
                );
                if (!deleted.rowCount) {
                    return acknowledge(callback, { ok: false, error: 'This message cannot be deleted.' });
                }

                const message = deleted.rows[0];
                const members = await db.query(
                    'SELECT user_id FROM conversation_members WHERE conversation_id = $1',
                    [message.conversationId]
                );
                for (const member of members.rows) {
                    io.to(`user:${member.user_id}`).emit('chat:message:deleted', message);
                }
                return acknowledge(callback, { ok: true });
            } catch (error) {
                console.error('Message delete failed:', error.message);
                return acknowledge(callback, { ok: false, error: 'Could not delete this message.' });
            }
        });

        // SEND VOICE MESSAGE
        socket.on('chat:voice', async (payload, callback) => {
            try {
                const conversationId = payload?.conversationId;
                const audioBase64 = typeof payload?.audioBase64 === 'string' ? payload.audioBase64 : '';
                const mimeType = String(payload?.mimeType || '').toLowerCase();
                const duration = Number(payload?.durationSeconds);
                const allowed = ['audio/webm', 'audio/ogg', 'audio/mp4', 'audio/mpeg'];
                if (!Number.isSafeInteger(conversationId) || conversationId < 1 ||
                    !audioBase64 || audioBase64.length > 3500000 ||
                    !/^[A-Za-z0-9+/]+={0,2}$/.test(audioBase64) ||
                    !allowed.includes(mimeType) || !Number.isFinite(duration) || duration < 1 || duration > 60) {
                    return acknowledge(callback, { ok: false, error: 'Voice messages must be valid audio up to 60 seconds.' });
                }
                const membership = await db.query(
                    `SELECT 1 FROM conversation_members WHERE conversation_id = $1 AND user_id = $2`,
                    [conversationId, userId]
                );
                if (!membership.rowCount) return acknowledge(callback, { ok: false, error: 'Conversation not found.' });

                const inserted = await db.query(
                    `INSERT INTO messages
                        (conversation_id, sender_id, body, message_type, media_data, media_mime, duration_seconds)
                     VALUES ($1, $2, 'Voice message', 'voice', decode($3, 'base64'), $4, $5)
                     RETURNING id, conversation_id, sender_id, body, created_at, duration_seconds`,
                    [conversationId, userId, audioBase64, mimeType, Math.round(duration)]
                );
                const sender = await db.query('SELECT display_name FROM users WHERE id = $1', [userId]);
                const row = inserted.rows[0];
                const message = {
                    id: row.id, conversationId: row.conversation_id, senderId: row.sender_id,
                    senderName: sender.rows[0]?.display_name || 'Relay user',
                    body: row.body, createdAt: row.created_at, type: 'voice',
                    durationSeconds: row.duration_seconds, audioUrl: `/api/messages/${row.id}/audio`
                };
                const members = await db.query(
                    'SELECT user_id FROM conversation_members WHERE conversation_id = $1',
                    [conversationId]
                );
                for (const member of members.rows) io.to(`user:${member.user_id}`).emit('chat:message', message);
                return acknowledge(callback, { ok: true, message });
            } catch (error) {
                console.error('Voice message save failed:', error.message);
                return acknowledge(callback, { ok: false, error: 'Could not save the voice message.' });
            }
        });

        // START CALL
        socket.on('call:start', async (payload, callback) => {
            try {
                const conversationId = payload?.conversationId;

                if (
                    !Number.isSafeInteger(conversationId) ||
                    conversationId < 1
                ) {
                    return acknowledge(callback, {
                        ok: false,
                        error: 'Invalid conversation.'
                    });
                }

                const conversationResult = await db.query(
                    `SELECT id, is_group AS "isGroup"
                     FROM conversations
                     WHERE id = $1`,
                    [conversationId]
                );

                const conversation = conversationResult.rows[0];

                const membersResult = await db.query(
                    `SELECT
                        cm.user_id AS "userId",
                        u.display_name AS "displayName"
                     FROM conversation_members cm
                     JOIN users u ON u.id = cm.user_id
                     WHERE cm.conversation_id = $1`,
                    [conversationId]
                );

                const members = membersResult.rows;

                if (
                    !conversation ||
                    conversation.isGroup !== false ||
                    members.length !== 2 ||
                    !members.some(member => member.userId === userId)
                ) {
                    return acknowledge(callback, {
                        ok: false,
                        error: 'Calls are available in authorized private conversations only.'
                    });
                }

                const recipient = members.find(
                    member => member.userId !== userId
                );

                if (!recipient) {
                    return acknowledge(callback, {
                        ok: false,
                        error: 'Could not find the other participant.'
                    });
                }

                if (
                    activeCallByUser.has(userId) ||
                    activeCallByUser.has(recipient.userId)
                ) {
                    return acknowledge(callback, {
                        ok: false,
                        error: 'One of the participants is already in a call.'
                    });
                }

                const callerResult = await db.query(
                    `SELECT display_name
                     FROM users
                     WHERE id = $1`,
                    [userId]
                );

                const call = {
                    callId: randomUUID(),
                    conversationId,
                    callerId: userId,
                    recipientId: recipient.userId,
                    status: 'ringing'
                };

                await db.query(
                    `INSERT INTO call_logs (call_id, conversation_id, caller_id, recipient_id, status)
                     VALUES ($1, $2, $3, $4, 'ringing')`,
                    [call.callId, conversationId, userId, recipient.userId]
                );

                activeCalls.set(call.callId, call);
                activeCallByUser.set(userId, call.callId);
                activeCallByUser.set(recipient.userId, call.callId);

                io.to(`user:${recipient.userId}`).emit('call:incoming', {
                    callId: call.callId,
                    conversationId,
                    callerId: userId,
                    callerName: callerResult.rows[0]?.display_name || 'Relay user'
                });

                return acknowledge(callback, {
                    ok: true,
                    callId: call.callId,
                    recipientName: recipient.displayName || 'Relay user'
                });

            } catch (error) {
                console.error('Call start failed:', error.message);

                return acknowledge(callback, {
                    ok: false,
                    error: 'Could not start call.'
                });
            }
        });

        // ACCEPT CALL
        socket.on('call:accept', (payload, callback) => {
            const call = getCallForParticipant(payload?.callId, userId);

            if (
                !call ||
                call.recipientId !== userId ||
                call.status !== 'ringing'
            ) {
                return acknowledge(callback, {
                    ok: false,
                    error: 'This call is no longer available.'
                });
            }

            call.status = 'accepted';
            db.query(
                `UPDATE call_logs SET status = 'connected', answered_at = NOW()
                 WHERE call_id = $1`,
                [call.callId]
            ).catch(error => console.error('Call history answer update failed:', error.message));

            io.to(`user:${call.callerId}`).emit('call:accepted', {
                callId: call.callId,
                conversationId: call.conversationId,
                peerId: userId
            });

            return acknowledge(callback, { ok: true });
        });

        // REJECT CALL
        socket.on('call:reject', (payload, callback) => {
            const call = getCallForParticipant(payload?.callId, userId);

            if (
                !call ||
                call.recipientId !== userId ||
                call.status !== 'ringing'
            ) {
                return acknowledge(callback, {
                    ok: false,
                    error: 'This call is no longer available.'
                });
            }

            endCall(call, 'call:rejected', 'rejected');

            return acknowledge(callback, { ok: true });
        });

        // WEBRTC SIGNALING
        for (const event of [
            'call:offer',
            'call:answer',
            'call:ice',
            'call:ice-candidate'
        ]) {
            socket.on(event, (payload, callback) => {
                const call = getCallForParticipant(
                    payload?.callId,
                    userId
                );

                if (!call || call.status !== 'accepted') {
                    return acknowledge(callback, {
                        ok: false,
                        error: 'No accepted call exists.'
                    });
                }

                const otherUserId = userId === call.callerId
                    ? call.recipientId
                    : call.callerId;

                const field = event === 'call:ice' || event === 'call:ice-candidate'
                    ? 'candidate'
                    : 'description';

                const value = payload?.[field];

                if (
                    !value ||
                    typeof value !== 'object' ||
                    Array.isArray(value)
                ) {
                    return acknowledge(callback, {
                        ok: false,
                        error: 'Invalid call signaling data.'
                    });
                }

                io.to(`user:${otherUserId}`).emit(event, {
                    callId: call.callId,
                    [field]: value
                });

                return acknowledge(callback, { ok: true });
            });
        }

        // END CALL
        socket.on('call:end', (payload, callback) => {
            const call = getCallForParticipant(payload?.callId, userId);

            if (!call) {
                return acknowledge(callback, {
                    ok: false,
                    error: 'Call not found.'
                });
            }

            endCall(call, 'call:ended', 'ended');

            return acknowledge(callback, { ok: true });
        });

        // DISCONNECT
        socket.on('disconnect', () => {
            console.log('Relay socket disconnected:', socket.id);

            const room = io.sockets.adapter.rooms.get(`user:${userId}`);

            if (room?.size) return;

            const callId = activeCallByUser.get(userId);
            const call = callId ? activeCalls.get(callId) : null;

            if (call) {
                endCall(call, 'call:ended', 'disconnected');
            }
        });
    }

    initializeSocket();
};
