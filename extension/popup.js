'use strict';

document.addEventListener('DOMContentLoaded', () => {
    const statusEl = document.getElementById('status');
    const btnOpen = document.getElementById('btn-open');
    const btnPanel = document.getElementById('btn-panel');
    const btnCmd = document.getElementById('btn-cmd');

    let activeYtmTabId = null;

    chrome.tabs.query({ url: 'https://music.youtube.com/*' }, (tabs) => {
        if (Array.isArray(tabs) && tabs.length > 0) {
            const chosen = tabs.find((t) => t.active) || tabs[0];
            activeYtmTabId = chosen.id;
            statusEl.textContent = 'Aktywna karta YouTube Music jest połączona z PrismPlay.';
            btnOpen.textContent = 'Przejdź do karty YouTube Music';
            btnPanel.disabled = false;
            btnCmd.disabled = false;
        } else {
            statusEl.textContent = 'Otwórz music.youtube.com, aby używać panelu PrismPlay.';
            btnPanel.disabled = true;
            btnCmd.disabled = true;
        }
    });

    btnOpen.addEventListener('click', () => {
        if (activeYtmTabId !== null) {
            chrome.tabs.update(activeYtmTabId, { active: true });
            window.close();
        } else {
            chrome.tabs.create({ url: 'https://music.youtube.com/' });
            window.close();
        }
    });

    btnPanel.addEventListener('click', () => {
        if (activeYtmTabId === null) return;
        chrome.tabs.sendMessage(activeYtmTabId, { type: 'prism-open-panel' }, () => {
            void chrome.runtime.lastError;
            window.close();
        });
    });

    btnCmd.addEventListener('click', () => {
        if (activeYtmTabId === null) return;
        chrome.tabs.sendMessage(activeYtmTabId, { type: 'prism-open-palette' }, () => {
            void chrome.runtime.lastError;
            window.close();
        });
    });
});
