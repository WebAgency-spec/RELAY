(() => {
    const app = document.getElementById('app-screen');
    const sidebar = document.getElementById('conversation-sidebar');
    const backdrop = document.getElementById('sidebar-backdrop');
    const chatPanel = document.querySelector('.chat-panel');
    const railToggle = document.getElementById('rail-toggle');
    const sidebarToggle = document.getElementById('sidebar-toggle');
    const newChat = document.getElementById('new-chat');
    const railNewChat = document.getElementById('rail-new-chat');
    const railProfile = document.getElementById('rail-profile');
    const editProfile = document.getElementById('edit-profile');

    if (!app || !sidebar || !chatPanel) return;

    const mobile = window.matchMedia('(max-width: 760px)');
    const openDrawer = () => {
        app.classList.add('sidebar-open');
        document.body.classList.add('drawer-open');
        backdrop?.setAttribute('aria-hidden', 'false');
    };
    const closeDrawer = () => {
        app.classList.remove('sidebar-open');
        document.body.classList.remove('drawer-open');
        backdrop?.setAttribute('aria-hidden', 'true');
    };
    const toggleSidebar = () => {
        if (mobile.matches) {
            app.classList.contains('sidebar-open') ? closeDrawer() : openDrawer();
        } else {
            app.classList.toggle('sidebar-collapsed');
        }
    };

    railToggle?.addEventListener('click', toggleSidebar);
    sidebarToggle?.addEventListener('click', toggleSidebar);
    backdrop?.addEventListener('click', closeDrawer);
    railNewChat?.addEventListener('click', () => newChat?.click());
    railProfile?.addEventListener('click', () => editProfile?.click());

    document.addEventListener('click', (event) => {
        const item = event.target.closest('.conversation-item');
        if (item) {
            closeDrawer();
            app.classList.add('conversation-open');
        }
    });

    const addBackButton = () => {
        const header = chatPanel.querySelector('.relay-chat-header');
        if (!header || header.querySelector('.mobile-back-button')) return;
        const back = document.createElement('button');
        back.type = 'button';
        back.className = 'mobile-back-button';
        back.setAttribute('aria-label', 'Back to conversations');
        back.innerHTML = '<span aria-hidden="true">←</span>';
        back.addEventListener('click', () => {
            app.classList.remove('conversation-open');
            if (mobile.matches) openDrawer();
        });
        header.prepend(back);
    };

    const observer = new MutationObserver(() => {
        if (chatPanel.querySelector('.relay-chat')) {
            app.classList.add('conversation-open');
            addBackButton();
        } else {
            app.classList.remove('conversation-open');
        }
    });
    observer.observe(chatPanel, { childList: true, subtree: true });

    document.addEventListener('keydown', (event) => {
        if (event.key === 'Escape') {
            closeDrawer();
            app.classList.remove('sidebar-collapsed');
        }
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
            event.preventDefault();
            document.getElementById('search')?.focus();
        }
    });

    mobile.addEventListener('change', () => {
        closeDrawer();
        app.classList.remove('sidebar-collapsed');
        if (!mobile.matches && !chatPanel.querySelector('.relay-chat')) {
            app.classList.remove('conversation-open');
        }
    });

    window.addEventListener('resize', () => {
        if (!mobile.matches) closeDrawer();
    });
})();