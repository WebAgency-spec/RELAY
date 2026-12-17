

(() => {
    const modal = document.getElementById('profile-modal');
    const openButton = document.getElementById('edit-profile');
    const closeButton = document.getElementById('close-profile');
    const form = document.getElementById('profile-form');

    const usernameInput = document.getElementById('profile-username');
    const displayNameInput = document.getElementById('profile-display-name');
    const bioInput = document.getElementById('profile-bio');

    const status = document.getElementById('profile-status');
    const saveButton = document.getElementById('save-profile');

    if (!modal || !openButton || !form) {
        console.error('RELAY: Profile editor HTML is missing.');
        return;
    }

    function showStatus(message, error = false) {
        status.textContent = message;
        status.className = error
            ? 'profile-status error'
            : 'profile-status';
    }

    async function api(url, options = {}) {
        const response = await fetch(url, {
            credentials: 'same-origin',
            ...options,
            headers: {
                ...(options.body
                    ? { 'Content-Type': 'application/json' }
                    : {}),
                ...options.headers
            }
        });

        const data = await response.json().catch(() => ({}));

        if (!response.ok) {
            throw new Error(data.error || 'Request failed.');
        }

        return data;
    }

    async function openProfile() {
        modal.hidden = false;
        document.body.classList.add('profile-open');
        showStatus('Loading profile...');

        try {
            const data = await api('/api/profile');
            const user = data.user || {};

            usernameInput.value = user.username || '';
            displayNameInput.value = user.displayName || '';
            bioInput.value = user.bio || '';

            showStatus('');
            displayNameInput.focus();
        } catch (error) {
            showStatus(error.message, true);
        }
    }

    function closeProfile() {
        modal.hidden = true;
        document.body.classList.remove('profile-open');
    }

    openButton.addEventListener('click', openProfile);
    closeButton.addEventListener('click', closeProfile);

    modal.addEventListener('click', event => {
        if (event.target.matches('[data-close-profile]')) {
            closeProfile();
        }
    });

    document.addEventListener('keydown', event => {
        if (event.key === 'Escape' && !modal.hidden) {
            closeProfile();
        }
    });

    form.addEventListener('submit', async event => {
        event.preventDefault();

        const username = usernameInput.value.trim();
        const displayName = displayNameInput.value.trim();
        const bio = bioInput.value.trim();

        if (!/^[a-zA-Z0-9_]{3,20}$/.test(username)) {
            showStatus(
                'Username must be 3–20 letters, numbers or underscores.',
                true
            );
            return;
        }

        if (!displayName || displayName.length > 60) {
            showStatus('Display name must be 1–60 characters.', true);
            return;
        }

        if (bio.length > 160) {
            showStatus('Bio cannot exceed 160 characters.', true);
            return;
        }

        saveButton.disabled = true;
        saveButton.textContent = 'Saving...';
        showStatus('Saving changes...');

        try {
            await api('/api/profile', {
                method: 'PUT',
                body: JSON.stringify({
                    username,
                    displayName,
                    bio
                })
            });

            showStatus('Profile updated successfully!');
            saveButton.textContent = 'Saved ✓';

            setTimeout(() => window.location.reload(), 700);
        } catch (error) {
            showStatus(error.message, true);
            saveButton.disabled = false;
            saveButton.textContent = 'Save changes ↗';
        }
    });
})();
