/**
 * ============================================================================
 * Reading App - Literary Reader & Real-Time Contextual Translator
 * ============================================================================
 */

import { initializeApp, getApps, getApp } from 'https://www.gstatic.com/firebasejs/10.8.0/firebase-app.js';
import { getDatabase, ref, set, get, child, onValue, remove } from 'https://www.gstatic.com/firebasejs/10.8.0/firebase-database.js';

const firebaseConfig = {
    apiKey: "AIzaSyBT0StKCiled3K5uAi3lcrJlFALXI5KgvE",
    authDomain: "spy-game-4ce29.firebaseapp.com",
    databaseURL: "https://spy-game-4ce29-default-rtdb.europe-west1.firebasedatabase.app",
    projectId: "spy-game-4ce29",
    storageBucket: "spy-game-4ce29.firebasestorage.app",
    messagingSenderId: "20232358549",
    appId: "1:20232358549:web:feb22d19fb56e13ec9699c"
};

let db = null;
try {
    const fbApp = getApps().length ? getApp() : initializeApp(firebaseConfig);
    db = getDatabase(fbApp);
} catch (e) {
    console.warn('Firebase init warning in reading.js:', e);
}

class ReadingApp {
    constructor() {
        this.currentBook = null;
        this.currentChapterIndex = 0;
        this.booksManifest = [];
        this.offlineDict = {};
        this.translationCache = {};
        this.savedVocabulary = [];

        // Reader Preferences
        this.settings = {
            theme: 'theme-sepia',
            fontFamily: 'font-serif',
            fontSize: 19,
            lineHeight: 1.85,
            maxWidth: 740,
            targetLanguage: 'en'
        };

        // UI State
        this.activePopupTarget = null;
        this.isSelectingSentence = false;
        this.currentPopupData = null;
        this.activeLibraryFilter = 'all';

        // Web & Wikipedia Browser State
        this.webHistory = [];
        this.webHistoryIndex = -1;

        // Voice Read-Aloud & Speech State (Google Voice)
        this.isVoiceReading = false;
        this.isVoicePaused = false;
        this.voiceSpeed = parseFloat(localStorage.getItem('reading_voice_speed') || '1.0');
        this.voiceChunks = [];
        this.currentChunkIndex = 0;
        this.currentVoiceAudio = null;
        this.voiceWordTimer = null;
        this.voicePreloadAudio = null;
        this._speechKeepAlive = null;
        this._nextChunkTimer = null;
        this._isCancelingForNewChunk = false;
        this.currentActiveWordSpan = null;
        this.availableVoices = [];

        // Auth & Reading Bookmarks State
        this.currentUser = null;
        this.authMode = 'login';
        this.userBookmarks = [];
        this.userProgress = {};
        this._userSyncUnsubscribe = null;
        this._pendingResumeTarget = null;
        this._progressSaveTimer = null;

        // Bindings
        this.handleWordClick = this.handleWordClick.bind(this);
        this.handleTextSelection = this.handleTextSelection.bind(this);
        this.handleDocumentClick = this.handleDocumentClick.bind(this);
        this.handleScroll = this.handleScroll.bind(this);
    }

    async init() {
        this.cacheDOM();
        this.loadSettings();
        this.applySettings();
        this.bindEvents();
        this.loadSavedVocabulary();
        this.loadTranslationCache();
        this.initVoiceSystem();
        await this.restoreAuthSession();

        // Load offline dictionary and manifest in parallel
        this.loadOfflineDictionary().catch(err => console.warn('Offline dict load err:', err));
        this.loadManifest().catch(err => console.warn('Manifest load err:', err));

        // If logged in and has a saved bookmark, start directly at the last saved bookmark
        if (this.currentUser && this.userBookmarks.length > 0) {
            await this.jumpToBookmark(this.userBookmarks[0]);
            return;
        }

        // Otherwise load last active book or default: Japanische Märchen (Gutenberg 23393)
        let defaultBookId = localStorage.getItem('reading_active_book_id') || 'japanische-maerchen';
        if (defaultBookId.startsWith('wiki-')) {
            defaultBookId = 'japanische-maerchen';
            try { localStorage.removeItem('reading_active_book_id'); } catch (e) {}
        }
        const defaultChapterIdx = parseInt(localStorage.getItem(`reading_book_${defaultBookId}_chapter`) || '0', 10);
        await this.loadBook(defaultBookId, defaultChapterIdx);
    }

    cacheDOM() {
        this.dom = {
            app: document.getElementById('reading-app'),
            topBar: document.getElementById('reader-top-bar'),
            bookTitleEl: document.getElementById('reader-book-title'),
            chapterSubEl: document.getElementById('reader-chapter-sub'),
            langBadgeEl: document.getElementById('reader-lang-badge'),
            progressBar: document.getElementById('reader-progress-bar'),
            viewport: document.getElementById('reader-viewport'),
            contentWrap: document.getElementById('reader-content-wrap'),
            bodyContent: document.getElementById('reader-body-content'),
            chapterHeading: document.getElementById('reader-chapter-heading'),
            chapterOrnament: document.getElementById('reader-chapter-ornament'),
            chapterMeta: document.getElementById('reader-chapter-meta'),
            prevBtn: document.getElementById('reader-prev-chapter-btn'),
            nextBtn: document.getElementById('reader-next-chapter-btn'),

            // Right-Side Translation Panel
            popup: document.getElementById('translation-popup'),
            popupLangBadge: document.getElementById('popup-lang-badge'),
            popupWordRow: document.getElementById('popup-word-row'),
            popupOriginal: document.getElementById('popup-original'),
            popupWordArrow: document.getElementById('popup-word-arrow'),
            popupWordMeaning: document.getElementById('popup-word-meaning'),
            popupPreview: document.getElementById('popup-sentence-preview'),
            popupTranslation: document.getElementById('popup-translation'),
            popupAudioBtn: document.getElementById('popup-audio-btn'),
            popupReadFromHereBtn: document.getElementById('popup-read-from-here-btn'),
            popupSaveBtn: document.getElementById('popup-save-btn'),
            popupCopyBtn: document.getElementById('popup-copy-btn'),
            popupCloseBtn: document.getElementById('popup-close-btn'),

            // Voice Player & Controls
            voiceBtn: document.getElementById('reader-voice-btn'),
            voicePlayer: document.getElementById('reader-voice-player'),
            voiceStatusIndicator: document.getElementById('voice-status-indicator'),
            voiceStatusText: document.getElementById('voice-status-text'),
            voiceLangBadge: document.getElementById('voice-lang-badge'),
            voiceLangSelect: document.getElementById('voice-lang-select'),
            voiceTextPreview: document.getElementById('voice-text-preview'),
            voicePrevBtn: document.getElementById('voice-prev-btn'),
            voicePlayPauseBtn: document.getElementById('voice-play-pause-btn'),
            voiceNextBtn: document.getElementById('voice-next-btn'),
            voiceStopBtn: document.getElementById('voice-stop-btn'),
            voiceCloseBtn: document.getElementById('voice-close-btn'),
            voiceSpeedSlider: document.getElementById('voice-speed-slider'),
            voiceSpeedVal: document.getElementById('voice-speed-val'),
            settingsVoiceSpeedSlider: document.getElementById('settings-voice-speed-slider'),
            settingsVoiceSpeedVal: document.getElementById('settings-voice-speed-val'),
            bookLangSelect: document.getElementById('settings-book-lang-select'),
            targetLangSelect: document.getElementById('settings-target-lang-select'),

            // Drawers & Modals
            overlay: document.getElementById('reader-drawer-overlay'),
            tocDrawer: document.getElementById('reader-toc-drawer'),
            tocList: document.getElementById('reader-toc-list'),
            settingsDrawer: document.getElementById('reader-settings-drawer'),
            vocabDrawer: document.getElementById('reader-vocab-drawer'),
            vocabList: document.getElementById('reader-vocab-list'),
            vocabCountBadge: document.getElementById('reader-vocab-count'),
            vocabSearchInput: document.getElementById('vocab-search-input'),
            libraryModal: document.getElementById('reader-library-modal'),
            bookShelfGrid: document.getElementById('reader-bookshelf-grid'),
            toast: document.getElementById('reader-toast'),

            // Web & Wikipedia Browser elements
            webBtn: document.getElementById('reader-web-btn'),
            webModal: document.getElementById('reader-web-modal'),
            webLangSelect: document.getElementById('web-lang-select'),
            webSearchInput: document.getElementById('web-search-input'),
            webSearchBtn: document.getElementById('web-search-submit-btn'),
            webSuggestions: document.getElementById('web-search-suggestions'),
            webQuickTopics: document.getElementById('web-quick-topics'),
            webNavBar: document.getElementById('web-nav-bar'),
            webNavBackBtn: document.getElementById('web-nav-back-btn'),
            webNavForwardBtn: document.getElementById('web-nav-forward-btn'),
            webNavNewBtn: document.getElementById('web-nav-new-btn'),
            webNavTitle: document.getElementById('web-nav-title'),
            webNavSourceLink: document.getElementById('web-nav-source-link'),

            // File upload, paste modal & Gutenberg fetch
            fileUploadInput: document.getElementById('custom-book-file-input'),
            openPasteBtn: document.getElementById('open-paste-modal-btn'),
            pasteModal: document.getElementById('reader-paste-modal'),
            pasteTitleInput: document.getElementById('paste-book-title-input'),
            pasteTextInput: document.getElementById('paste-book-text-input'),
            pasteSubmitBtn: document.getElementById('paste-book-submit-btn'),
            gutenbergUrlInput: document.getElementById('gutenberg-url-input'),
            gutenbergFetchBtn: document.getElementById('gutenberg-fetch-btn'),
            gutenbergHint: document.getElementById('gutenberg-help-hint'),

            // Auth & Bookmarks elements
            authBtn: document.getElementById('reader-auth-btn'),
            authDot: document.getElementById('reader-auth-dot'),
            authBtnText: document.getElementById('reader-auth-btn-text'),
            authModal: document.getElementById('reader-auth-modal'),
            authModalHeading: document.getElementById('auth-modal-heading'),
            authModalSubtext: document.getElementById('auth-modal-subtext'),
            authFormView: document.getElementById('auth-form-view'),
            authAccountView: document.getElementById('auth-account-view'),
            authTabLogin: document.getElementById('auth-tab-login'),
            authTabSignup: document.getElementById('auth-tab-signup'),
            authForm: document.getElementById('reader-auth-form'),
            authUsernameInput: document.getElementById('auth-username-input'),
            authPasswordInput: document.getElementById('auth-password-input'),
            authErrorMsg: document.getElementById('auth-error-msg'),
            authSubmitBtn: document.getElementById('auth-submit-btn'),
            authSubmitLabel: document.getElementById('auth-submit-label'),
            authProfileAvatar: document.getElementById('auth-profile-avatar'),
            authProfileUsername: document.getElementById('auth-profile-username'),
            authProfileStats: document.getElementById('auth-profile-stats'),
            authViewBookmarksBtn: document.getElementById('auth-view-bookmarks-btn'),
            authSignoutBtn: document.getElementById('auth-signout-btn'),

            bookmarkBtn: document.getElementById('reader-bookmark-btn'),
            bookmarkCountBadge: document.getElementById('reader-bookmark-count'),
            bookmarksDrawer: document.getElementById('reader-bookmarks-drawer'),
            bookmarksGuestState: document.getElementById('bookmarks-guest-state'),
            bookmarksUserState: document.getElementById('bookmarks-user-state'),
            bookmarksOpenLoginBtn: document.getElementById('bookmarks-open-login-btn'),
            bookmarksUserName: document.getElementById('bookmarks-user-name'),
            bookmarksLogoutBtn: document.getElementById('bookmarks-logout-btn'),
            bookmarkCurrentPercent: document.getElementById('bookmark-current-percent'),
            bookmarkCurrentLocation: document.getElementById('bookmark-current-location'),
            bookmarkCurrentSnippet: document.getElementById('bookmark-current-snippet'),
            bookmarkNoteInput: document.getElementById('bookmark-note-input'),
            bookmarkSaveCurrentBtn: document.getElementById('bookmark-save-current-btn'),
            bookmarksList: document.getElementById('reader-bookmarks-list'),

            resumeBanner: document.getElementById('reader-resume-banner'),
            resumeBannerTitle: document.getElementById('resume-banner-title'),
            resumeBannerDetail: document.getElementById('resume-banner-detail'),
            resumeBannerJumpBtn: document.getElementById('resume-banner-jump-btn'),
            resumeBannerDismissBtn: document.getElementById('resume-banner-dismiss-btn')
        };
    }

    bindEvents() {
        // Word click inside reader body
        if (this.dom.bodyContent) {
            this.dom.bodyContent.addEventListener('click', this.handleWordClick);
        }

        // Sentence / text selection inside reader body
        document.addEventListener('selectionchange', () => {
            // small debounce
            clearTimeout(this._selectionTimer);
            this._selectionTimer = setTimeout(this.handleTextSelection, 200);
        });

        // Dismiss popup on outside clicks or scroll
        document.addEventListener('pointerdown', this.handleDocumentClick);
        window.addEventListener('scroll', this.handleScroll, { passive: true });
        window.addEventListener('resize', () => this.repositionPopup());

        // Popup controls
        if (this.dom.popupAudioBtn) {
            this.dom.popupAudioBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                if (this.currentPopupData) {
                    this.speakText(this.currentPopupData.text, this.currentBook ? this.currentBook.language : 'de');
                }
            });
        }

        if (this.dom.popupReadFromHereBtn) {
            this.dom.popupReadFromHereBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                if (this.activePopupTarget) {
                    const target = this.activePopupTarget;
                    this.hidePopup();
                    this.startVoiceReadingFromWord(target);
                }
            });
        }

        if (this.dom.popupSaveBtn) {
            this.dom.popupSaveBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                this.toggleSaveCurrentPopup();
            });
        }

        if (this.dom.popupCopyBtn) {
            this.dom.popupCopyBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                if (this.currentPopupData) {
                    const copyText = this.currentPopupData.sentenceTranslation || this.currentPopupData.translation;
                    if (copyText) {
                        navigator.clipboard.writeText(copyText);
                        this.showToast('Copied translation to clipboard!');
                    }
                }
            });
        }

        if (this.dom.popupCloseBtn) {
            this.dom.popupCloseBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                this.hidePopup();
            });
        }

        // Top bar buttons
        document.getElementById('reader-toc-btn')?.addEventListener('click', () => this.openDrawer('toc'));
        document.getElementById('reader-title-trigger')?.addEventListener('click', () => this.openDrawer('toc'));
        document.getElementById('reader-library-btn')?.addEventListener('click', () => this.openLibraryModal());
        document.getElementById('reader-settings-btn')?.addEventListener('click', () => this.openDrawer('settings'));
        document.getElementById('reader-vocab-btn')?.addEventListener('click', () => this.openDrawer('vocab'));

        // Drawer close buttons
        document.querySelectorAll('.drawer-close-btn').forEach(btn => {
            btn.addEventListener('click', () => this.closeAllDrawers());
        });
        this.dom.overlay?.addEventListener('click', () => this.closeAllDrawers());

        // Chapter pagination
        this.dom.prevBtn?.addEventListener('click', () => this.prevChapter());
        this.dom.nextBtn?.addEventListener('click', () => this.nextChapter());

        // Settings theme buttons
        document.querySelectorAll('.theme-opt-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                const theme = btn.dataset.theme;
                this.setTheme(theme);
            });
        });

        // Settings font buttons
        document.querySelectorAll('.font-opt-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                const font = btn.dataset.font;
                this.setFontFamily(font);
            });
        });

        // Font size slider
        const fontSizeSlider = document.getElementById('settings-font-size-slider');
        fontSizeSlider?.addEventListener('input', (e) => {
            const size = parseInt(e.target.value, 10);
            this.setFontSize(size);
            document.getElementById('font-size-val').textContent = `${size}px`;
        });

        // Line height slider
        const lineHeightSlider = document.getElementById('settings-line-height-slider');
        lineHeightSlider?.addEventListener('input', (e) => {
            const lh = parseFloat(e.target.value);
            this.setLineHeight(lh);
            document.getElementById('line-height-val').textContent = lh.toFixed(1);
        });

        // Width slider
        const widthSlider = document.getElementById('settings-width-slider');
        widthSlider?.addEventListener('input', (e) => {
            const w = parseInt(e.target.value, 10);
            this.setMaxWidth(w);
            document.getElementById('width-val').textContent = `${w}px`;
        });

        // Vocab search
        this.dom.vocabSearchInput?.addEventListener('input', (e) => {
            this.renderVocabularyList(e.target.value.toLowerCase().trim());
        });

        // Export Vocab
        document.getElementById('export-vocab-csv-btn')?.addEventListener('click', () => this.exportVocabularyCSV());
        document.getElementById('export-vocab-json-btn')?.addEventListener('click', () => this.exportVocabularyJSON());
        document.getElementById('clear-vocab-btn')?.addEventListener('click', () => {
            if (confirm('Are you sure you want to clear your saved vocabulary?')) {
                this.savedVocabulary = [];
                this.saveVocabularyToStorage();
                this.renderVocabularyList();
                this.showToast('Vocabulary cleared');
            }
        });

        // Custom File Upload
        this.dom.fileUploadInput?.addEventListener('change', (e) => {
            const file = e.target.files[0];
            if (file) this.handleFileUpload(file);
        });

        // Paste Text Modal bindings
        this.dom.openPasteBtn?.addEventListener('click', () => {
            this.openPasteModal();
        });

        this.dom.pasteSubmitBtn?.addEventListener('click', () => {
            const title = this.dom.pasteTitleInput?.value.trim() || 'Custom Story';
            const text = this.dom.pasteTextInput?.value.trim();
            if (!text) {
                alert('Please paste some text to read.');
                return;
            }
            this.createCustomBook(title, text);
            this.closeAllDrawers();
        });

        // Gutenberg URL fetch
        this.dom.gutenbergFetchBtn?.addEventListener('click', () => {
            const url = this.dom.gutenbergUrlInput?.value.trim();
            if (url) this.loadGutenbergFromUrl(url);
        });

        // Web & Wikipedia Browser bindings
        this.dom.webBtn?.addEventListener('click', () => this.openWebModal());
        this.dom.webSearchInput?.addEventListener('input', (e) => this.handleWebSearchInput(e.target.value));
        this.dom.webSearchInput?.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                this.triggerWebSearch();
            }
        });
        this.dom.webSearchBtn?.addEventListener('click', () => this.triggerWebSearch());
        this.dom.webLangSelect?.addEventListener('change', () => this.renderQuickTopics());
        this.dom.webNavBackBtn?.addEventListener('click', () => this.navigateWebHistory(-1));
        this.dom.webNavForwardBtn?.addEventListener('click', () => this.navigateWebHistory(1));
        this.dom.webNavNewBtn?.addEventListener('click', () => this.openWebModal());

        // Voice Read-Aloud & Player bindings
        this.dom.voiceBtn?.addEventListener('click', () => this.toggleVoicePlayer());
        this.dom.voicePlayPauseBtn?.addEventListener('click', () => this.toggleVoicePlayPause());
        this.dom.voiceStopBtn?.addEventListener('click', () => this.stopVoiceReading());
        this.dom.voicePrevBtn?.addEventListener('click', () => this.prevVoiceSentence());
        this.dom.voiceNextBtn?.addEventListener('click', () => this.nextVoiceSentence());
        this.dom.voiceCloseBtn?.addEventListener('click', () => this.closeVoicePlayer());

        // Voice speed presets & sliders
        document.querySelectorAll('.voice-speed-pill').forEach(pill => {
            pill.addEventListener('click', () => {
                const spd = parseFloat(pill.dataset.speed);
                if (!isNaN(spd)) this.setVoiceSpeed(spd);
            });
        });

        this.dom.voiceSpeedSlider?.addEventListener('input', (e) => {
            const spd = parseFloat(e.target.value);
            if (!isNaN(spd)) this.setVoiceSpeed(spd);
        });

        this.dom.settingsVoiceSpeedSlider?.addEventListener('input', (e) => {
            const spd = parseFloat(e.target.value);
            if (!isNaN(spd)) this.setVoiceSpeed(spd);
        });

        // Spacebar shortcut to toggle play/pause when voice player is active
        window.addEventListener('keydown', (e) => {
            if (e.code === 'Space' && this.isVoiceReading && !['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName)) {
                e.preventDefault();
                this.toggleVoicePlayPause();
            }
        });

        // Auth & Bookmarks bindings
        this.dom.authBtn?.addEventListener('click', () => this.openAuthModal());
        this.dom.bookmarkBtn?.addEventListener('click', () => this.openDrawer('bookmarks'));
        this.dom.langBadgeEl?.addEventListener('click', () => {
            this.openDrawer('settings');
            setTimeout(() => this.dom.bookLangSelect?.focus(), 160);
        });
        this.dom.bookLangSelect?.addEventListener('change', (e) => {
            this.setBookLanguage(e.target.value);
        });
        this.dom.voiceLangSelect?.addEventListener('change', (e) => {
            this.setBookLanguage(e.target.value);
        });
        this.dom.targetLangSelect?.addEventListener('change', (e) => {
            this.setTargetLanguage(e.target.value);
        });
        this.dom.bookmarksOpenLoginBtn?.addEventListener('click', () => this.openAuthModal());
        this.dom.bookmarksLogoutBtn?.addEventListener('click', () => this.signOut());
        this.dom.authSignoutBtn?.addEventListener('click', () => {
            this.signOut();
            this.closeAllDrawers();
        });
        this.dom.authViewBookmarksBtn?.addEventListener('click', () => this.openDrawer('bookmarks'));

        this.dom.authTabLogin?.addEventListener('click', () => this.setAuthMode('login'));
        this.dom.authTabSignup?.addEventListener('click', () => this.setAuthMode('signup'));
        this.dom.authForm?.addEventListener('submit', (e) => {
            e.preventDefault();
            this.handleAuthSubmit();
        });

        this.dom.bookmarkSaveCurrentBtn?.addEventListener('click', () => {
            const note = this.dom.bookmarkNoteInput?.value.trim() || '';
            this.saveCurrentBookmark(note);
        });
        this.dom.bookmarkNoteInput?.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                const note = this.dom.bookmarkNoteInput?.value.trim() || '';
                this.saveCurrentBookmark(note);
            }
        });

        this.dom.resumeBannerJumpBtn?.addEventListener('click', () => {
            if (this._pendingResumeTarget) {
                this.jumpToBookmark(this._pendingResumeTarget);
            }
        });
        this.dom.resumeBannerDismissBtn?.addEventListener('click', () => {
            this.hideResumeBanner();
        });
    }

    // =========================================================================
    // Data Loading & Manifest
    // =========================================================================

    async loadOfflineDictionary() {
        try {
            const res = await fetch('assets/books/common-dict.json');
            if (res.ok) {
                this.offlineDict = await res.json();
            }
        } catch (err) {
            console.warn('Could not load offline dictionary:', err);
        }
    }

    async loadManifest() {
        try {
            const res = await fetch('assets/books/manifest.json');
            if (res.ok) {
                this.booksManifest = await res.json();
            }
        } catch (err) {
            console.warn('Could not load books manifest:', err);
        }

        // 1. Merge locally stored custom/uploaded books from localStorage (excluding temporary web articles)
        try {
            const localCustom = JSON.parse(localStorage.getItem('reading_custom_books') || '{}');
            let cleanedLocal = false;
            Object.keys(localCustom).forEach(key => {
                if (key.startsWith('wiki-') || localCustom[key].isWebArticle) {
                    delete localCustom[key];
                    cleanedLocal = true;
                }
            });
            if (cleanedLocal) {
                localStorage.setItem('reading_custom_books', JSON.stringify(localCustom));
            }

            Object.values(localCustom).forEach(book => {
                if (!book.id.startsWith('wiki-') && !book.isWebArticle && book.language !== 'fr' && book.language !== 'es' && !this.booksManifest.find(b => b.id === book.id)) {
                    this.booksManifest.unshift({
                        id: book.id,
                        title: book.title,
                        author: book.author || 'Custom Upload',
                        language: book.language || 'de',
                        languageName: book.languageName || 'German',
                        description: book.description || 'Uploaded Book',
                        difficulty: book.difficulty || 'Custom Book',
                        difficultyLevel: book.difficultyLevel || 'intermediate',
                        chaptersCount: book.chapters ? book.chapters.length : 1,
                        isCloud: true,
                        source: 'cloud',
                        updatedAt: book.updatedAt || Date.now()
                    });
                }
            });
        } catch (e) {
            console.warn('Could not load local custom books:', e);
        }

        // 2. Fetch shared cloud books from Firebase Realtime Database
        if (db) {
            try {
                const snapshot = await get(ref(db, 'reading_books_meta'));
                if (snapshot.exists()) {
                    const cloudMetaMap = snapshot.val();
                    Object.values(cloudMetaMap).forEach(meta => {
                        if (!meta.id.startsWith('wiki-') && !meta.isWebArticle && meta.language !== 'fr' && meta.language !== 'es') {
                            const existingIdx = this.booksManifest.findIndex(b => b.id === meta.id);
                            if (existingIdx >= 0) {
                                this.booksManifest[existingIdx] = meta;
                            } else {
                                this.booksManifest.unshift(meta);
                            }
                        }
                    });
                }

                // Setup realtime listener so books uploaded or deleted appear or disappear instantly!
                onValue(ref(db, 'reading_books_meta'), (snapshot) => {
                    const cloudMetaMap = snapshot.exists() ? snapshot.val() : {};
                    const cloudIds = Object.keys(cloudMetaMap);

                    // Remove any cloud books that were deleted from Firebase
                    this.booksManifest = this.booksManifest.filter(b => {
                        if (b.isCloud || b.source === 'cloud') {
                            return cloudIds.includes(b.id);
                        }
                        return true;
                    });

                    // Add or update cloud books
                    Object.values(cloudMetaMap).forEach(meta => {
                        if (!meta.id.startsWith('wiki-') && !meta.isWebArticle && meta.language !== 'fr' && meta.language !== 'es') {
                            const existingIdx = this.booksManifest.findIndex(b => b.id === meta.id);
                            if (existingIdx === -1) {
                                this.booksManifest.unshift(meta);
                            } else {
                                this.booksManifest[existingIdx] = meta;
                            }
                        }
                    });

                    if (this.dom.libraryModal?.classList.contains('open')) {
                        this.renderBookshelf();
                    }
                });
            } catch (err) {
                console.warn('Could not load cloud books metadata from Firebase:', err);
            }
        }
    }

    async loadBook(bookId, chapterIndex = 0, options = {}) {
        try {
            this.showToast('Loading book...');
            let bookData = null;

            // 1. Try local assets/books/
            try {
                const res = await fetch(`assets/books/${bookId}.json`);
                if (res.ok) {
                    bookData = await res.json();
                }
            } catch (e) {}

            // 2. Try localStorage custom books
            if (!bookData) {
                try {
                    const localCustom = JSON.parse(localStorage.getItem('reading_custom_books') || '{}');
                    if (localCustom[bookId]) {
                        bookData = localCustom[bookId];
                    }
                } catch (e) {}
            }

            // 3. Try Firebase Realtime Database cloud library
            if (!bookData && db) {
                this.showToast('Fetching book from Cloud Library...');
                const snapshot = await get(ref(db, `reading_books/${bookId}`));
                if (snapshot.exists()) {
                    bookData = snapshot.val();
                    // Cache in localStorage for future fast loading
                    try {
                        const local = JSON.parse(localStorage.getItem('reading_custom_books') || '{}');
                        local[bookId] = bookData;
                        localStorage.setItem('reading_custom_books', JSON.stringify(local));
                    } catch (e) {}
                }
            }

            if (!bookData) {
                if (bookId !== 'japanische-maerchen') {
                    console.warn(`Book "${bookId}" not found, falling back to japanische-maerchen`);
                    try {
                        localStorage.setItem('reading_active_book_id', 'japanische-maerchen');
                    } catch (e) {}
                    return this.loadBook('japanische-maerchen', 0);
                }
                throw new Error(`Book "${bookId}" not found in assets, local storage, or cloud library.`);
            }

            // Apply any manual language override saved by the user for this book
            let manualOverride = null;
            try {
                const overrides = JSON.parse(localStorage.getItem('reading_book_lang_overrides') || '{}');
                if (overrides[bookId]) manualOverride = overrides[bookId];
            } catch (e) {}

            if (manualOverride) {
                bookData.language = manualOverride.code;
                bookData.languageName = manualOverride.name;
                bookData.languageManual = true;
            } else if (!bookData.languageManual) {
                // Auto-detect book language from actual chapter prose and heal previously mis-tagged books
                const detected = this.detectBookLanguage(bookData.chapters, bookData.language || 'de');
                if (!bookData.language || (detected.confident && detected.code !== bookData.language)) {
                    bookData.language = detected.code;
                    bookData.languageName = detected.name;
                    try {
                        const localCustom = JSON.parse(localStorage.getItem('reading_custom_books') || '{}');
                        if (localCustom[bookId]) {
                            localCustom[bookId].language = detected.code;
                            localCustom[bookId].languageName = detected.name;
                            localStorage.setItem('reading_custom_books', JSON.stringify(localCustom));
                        }
                        const manifestEntry = this.booksManifest.find(b => b.id === bookId);
                        if (manifestEntry) {
                            manifestEntry.language = detected.code;
                            manifestEntry.languageName = detected.name;
                        }
                        if (db && (bookData.isCloud || bookData.source === 'cloud')) {
                            set(ref(db, `reading_books/${bookId}/language`), detected.code).catch(() => {});
                            set(ref(db, `reading_books/${bookId}/languageName`), detected.name).catch(() => {});
                            set(ref(db, `reading_books_meta/${bookId}/language`), detected.code).catch(() => {});
                            set(ref(db, `reading_books_meta/${bookId}/languageName`), detected.name).catch(() => {});
                        }
                    } catch (e) {}
                }
            }

            this.currentBook = bookData;
            this.currentChapterIndex = Math.min(Math.max(0, chapterIndex), (this.currentBook.chapters?.length || 1) - 1);

            localStorage.setItem('reading_active_book_id', bookId);
            this.renderBookMeta();
            this.renderTOC();
            this.renderChapter(this.currentChapterIndex, { skipScrollTop: options.skipScrollTop });
            this.updateVoiceLanguageBadge();
            this.closeAllDrawers();
            this.showToast(`Opened: ${this.currentBook.title}`);

            if (!options.skipResumePrompt) {
                this.checkAndShowResumeBanner();
            } else {
                this.hideResumeBanner();
            }
        } catch (err) {
            console.error('Failed to load book:', err);
            this.showToast('Failed to load book data. Please check connection.');
        }
    }

    detectBookLanguage(chapters = [], rawMetaLang = 'de') {
        const langMap = {
            'en': 'English',
            'de': 'German',
            'fr': 'French',
            'es': 'Spanish',
            'it': 'Italian',
            'ru': 'Russian',
            'ja': 'Japanese',
            'nl': 'Dutch'
        };

        // Sample prose from substantive chapters (skipping short cover/title/copyright pages)
        const allPlain = (chapters || []).map(c =>
            (c && c.html) ? c.html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim() : ''
        );
        const substantive = allPlain.filter(t => t.length >= 120);
        const pool = substantive.length > 0 ? substantive.slice(0, 6) : allPlain.slice(0, 6);
        const sampleText = pool.join(' ').slice(0, 10000);

        if (sampleText.length > 20) {
            if (/[а-яА-ЯёЁ]{3,}/.test(sampleText)) {
                return { code: 'ru', name: 'Russian', confident: true };
            }
            const enScore = (sampleText.match(/\b(the|and|of|to|in|is|that|was|for|with|his|her|you|they|from|have|this|not|but|had|she|were|which|their|would|there|been|what|when|who)\b/gi) || []).length;
            const deScore = (sampleText.match(/\b(und|der|die|das|nicht|ist|ein|eine|mit|sich|auf|für|von|dem|den|zu|als|auch|es|an|werden|aus|er|hat|daß|dass|aber|wird|bei|war|noch|wie|einem|über|einen)\b|[äöüßÄÖÜ]/gi) || []).length;
            const itScore = (sampleText.match(/\b(che|non|per|una|con|del|della|sono|come|più|suo|sua|nel|nella|questo|questa|anche|essere|hanno)\b/gi) || []).length;
            const frScore = (sampleText.match(/\b(les|des|une|dans|pour|que|qui|pas|sur|avec|plus|est|sont|mais|comme|tout|nous|vous|elle)\b/gi) || []).length;
            const esScore = (sampleText.match(/\b(que|los|las|una|por|para|con|del|como|pero|más|sus|este|esta|todo|cuando|sobre)\b/gi) || []).length;

            const scores = [
                { code: 'en', name: 'English', score: enScore },
                { code: 'de', name: 'German', score: deScore },
                { code: 'it', name: 'Italian', score: itScore },
                { code: 'fr', name: 'French', score: frScore },
                { code: 'es', name: 'Spanish', score: esScore }
            ].sort((a, b) => b.score - a.score);

            if (scores[0].score >= 4 && scores[0].score > scores[1].score) {
                return { code: scores[0].code, name: scores[0].name, confident: true };
            }
        }

        const cleanMeta = (rawMetaLang || 'de').toLowerCase().split('-')[0].split('_')[0].slice(0, 2);
        const finalCode = cleanMeta || 'de';
        return {
            code: finalCode,
            name: langMap[finalCode] || 'German',
            confident: false
        };
    }

    renderBookMeta() {
        if (!this.currentBook) return;
        const srcCode = (this.currentBook.language || 'de').toLowerCase();
        const tgtCode = (this.settings.targetLanguage || 'en').toLowerCase();

        if (this.dom.bookTitleEl) {
            this.dom.bookTitleEl.textContent = this.currentBook.title;
        }
        if (this.dom.langBadgeEl) {
            const displayTgt = tgtCode === 'zh-cn' ? 'ZH' : tgtCode.toUpperCase();
            if (srcCode === 'en' && tgtCode === 'en') {
                this.dom.langBadgeEl.textContent = 'EN · DEF';
            } else {
                this.dom.langBadgeEl.textContent = `${srcCode.toUpperCase()} → ${displayTgt}`;
            }
        }
        if (this.dom.bookLangSelect) {
            this.dom.bookLangSelect.value = srcCode;
        }
        if (this.dom.voiceLangSelect) {
            this.dom.voiceLangSelect.value = srcCode;
        }
    }

    renderTOC() {
        if (!this.currentBook || !this.dom.tocList) return;
        this.dom.tocList.innerHTML = '';

        this.currentBook.chapters.forEach((chap, idx) => {
            const li = document.createElement('li');
            li.className = `toc-item ${idx === this.currentChapterIndex ? 'active' : ''}`;
            li.innerHTML = `
                <span>${chap.title}</span>
                <span class="toc-num">#${idx + 1}</span>
            `;
            li.addEventListener('click', () => {
                this.renderChapter(idx);
                this.closeAllDrawers();
            });
            this.dom.tocList.appendChild(li);
        });
    }

    // =========================================================================
    // Chapter Rendering & Word Tokenization
    // =========================================================================

    renderChapter(index, options = {}) {
        if (!this.currentBook || !this.currentBook.chapters[index]) return;
        this.currentChapterIndex = index;
        const chap = this.currentBook.chapters[index];

        // Save progress in localStorage
        localStorage.setItem(`reading_book_${this.currentBook.id}_chapter`, index);

        // Update top-bar subtitle
        if (this.dom.chapterSubEl) {
            this.dom.chapterSubEl.textContent = chap.title;
        }

        // Ornament
        if (this.dom.chapterOrnament) {
            this.dom.chapterOrnament.innerHTML = chap.headpiece || '';
        }

        // Heading & Meta
        if (this.dom.chapterHeading) {
            this.dom.chapterHeading.textContent = chap.title;
        }
        if (this.dom.chapterMeta) {
            this.dom.chapterMeta.textContent = `${this.currentBook.title} • Chapter ${index + 1} of ${this.currentBook.chapters.length}`;
        }

        // Chapter HTML Body with Word-level Interactive Tokenization
        if (this.dom.bodyContent) {
            this.dom.bodyContent.innerHTML = chap.html;
            this.tokenizeTextContent(this.dom.bodyContent);
        }

        // Update TOC Active State
        const tocItems = this.dom.tocList?.querySelectorAll('.toc-item');
        tocItems?.forEach((item, i) => {
            item.classList.toggle('active', i === index);
        });

        // Update Prev / Next Buttons
        if (this.dom.prevBtn) {
            this.dom.prevBtn.disabled = (index <= 0);
            const prevTitle = index > 0 ? this.currentBook.chapters[index - 1].title : '';
            this.dom.prevBtn.querySelector('.nav-label') && (this.dom.prevBtn.querySelector('.nav-label').textContent = prevTitle ? `← ${prevTitle}` : 'Previous');
        }

        if (this.dom.nextBtn) {
            this.dom.nextBtn.disabled = (index >= this.currentBook.chapters.length - 1);
            const nextTitle = index < this.currentBook.chapters.length - 1 ? this.currentBook.chapters[index + 1].title : '';
            this.dom.nextBtn.querySelector('.nav-label') && (this.dom.nextBtn.querySelector('.nav-label').textContent = nextTitle ? `${nextTitle} →` : 'Next');
        }

        // Update Web Navigation Bar if reading a web/Wikipedia article
        if (this.currentBook && this.currentBook.isWebArticle) {
            this.dom.webNavBar?.classList.add('show');
            if (this.dom.webNavTitle) {
                this.dom.webNavTitle.textContent = `${this.currentBook.title} (${chap.title})`;
            }
            if (this.dom.webNavSourceLink) {
                this.dom.webNavSourceLink.href = this.currentBook.webUrl || '#';
            }
        } else {
            this.dom.webNavBar?.classList.remove('show');
        }

        // Scroll to top unless restoring a bookmark position
        if (!options.skipScrollTop) {
            window.scrollTo({ top: 0, behavior: 'smooth' });
            this.scheduleAutoSaveProgress();
        }
        this.hidePopup();
        this.stopVoiceReading();
        this.voiceChunks = [];
        this.updateProgressBar();
    }

    prevChapter() {
        if (this.currentChapterIndex > 0) {
            this.renderChapter(this.currentChapterIndex - 1);
        }
    }

    nextChapter() {
        if (this.currentBook && this.currentChapterIndex < this.currentBook.chapters.length - 1) {
            this.renderChapter(this.currentChapterIndex + 1);
        }
    }

    /**
     * Walks all text nodes in the container and wraps each word in a <span class="reader-word">
     * while preserving all existing elements, dropcaps, formatting, and images.
     */
    tokenizeTextContent(container) {
        const walker = document.createTreeWalker(
            container,
            NodeFilter.SHOW_TEXT,
            {
                acceptNode: (node) => {
                    // Skip if parent is already a reader-word, script, style, or tag
                    if (!node.nodeValue.trim()) return NodeFilter.FILTER_REJECT;
                    const parentName = node.parentNode.nodeName.toLowerCase();
                    if (parentName === 'script' || parentName === 'style' || node.parentNode.classList?.contains('reader-word')) {
                        return NodeFilter.FILTER_REJECT;
                    }
                    return NodeFilter.FILTER_ACCEPT;
                }
            }
        );

        const nodesToProcess = [];
        let currentNode;
        while ((currentNode = walker.nextNode())) {
            nodesToProcess.push(currentNode);
        }

        const wordRegex = /([\p{L}\p{M}\d'-]+)/gu;

        nodesToProcess.forEach(textNode => {
            const text = textNode.nodeValue;
            if (!wordRegex.test(text)) return;
            wordRegex.lastIndex = 0;

            const fragment = document.createDocumentFragment();
            let lastIndex = 0;
            let match;

            while ((match = wordRegex.exec(text)) !== null) {
                // Preceding whitespace / punctuation
                if (match.index > lastIndex) {
                    fragment.appendChild(document.createTextNode(text.substring(lastIndex, match.index)));
                }

                const word = match[0];
                const span = document.createElement('span');
                span.className = 'reader-word';
                span.dataset.word = word;
                span.textContent = word;
                fragment.appendChild(span);

                lastIndex = wordRegex.lastIndex;
            }

            // Remaining text after last word
            if (lastIndex < text.length) {
                fragment.appendChild(document.createTextNode(text.substring(lastIndex)));
            }

            textNode.parentNode.replaceChild(fragment, textNode);
        });
    }

    // =========================================================================
    // Word Click & Sentence Selection Handlers
    // =========================================================================

    escapeHtml(str) {
        if (!str) return '';
        return String(str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }

    getSentenceDataForWord(wordSpan) {
        if (!wordSpan) return null;
        if (!this.voiceChunks || !this.voiceChunks.length) {
            this.voiceChunks = this.buildSpeechChunks();
        }

        const chunk = this.voiceChunks.find(c => c.items && c.items.some(item => item.span === wordSpan));
        if (!chunk || !chunk.items.length) {
            const fallbackSentence = this.getSentenceAroundElement(wordSpan);
            const rawWord = (wordSpan.dataset.word || wordSpan.textContent || '').trim();
            const cleanWord = rawWord.replace(/^[^\p{L}]+|[^\p{L}]+$/gu, '') || rawWord;
            return {
                plainSentence: fallbackSentence || cleanWord,
                taggedSentence: fallbackSentence ? fallbackSentence.replace(cleanWord, `<b>${cleanWord}</b>`) : `<b>${cleanWord}</b>`,
                htmlSourceSentence: this.escapeHtml(fallbackSentence || cleanWord),
                fullWord: cleanWord,
                wordSpans: [wordSpan],
                sentenceSpans: [wordSpan]
            };
        }

        const targetIdx = chunk.items.findIndex(item => item.span === wordSpan);
        // Group adjacent spans with empty afterText (e.g., dropcap initial letter + rest of word)
        let wordStartIdx = targetIdx;
        while (wordStartIdx > 0 && chunk.items[wordStartIdx - 1].afterText === '') {
            wordStartIdx--;
        }
        let wordEndIdx = targetIdx;
        while (wordEndIdx < chunk.items.length - 1 && chunk.items[wordEndIdx].afterText === '') {
            wordEndIdx++;
        }

        const wordSpans = [];
        let fullWord = '';
        for (let k = wordStartIdx; k <= wordEndIdx; k++) {
            wordSpans.push(chunk.items[k].span);
            fullWord += chunk.items[k].span.textContent.trim();
        }

        let taggedSentence = '';
        let htmlSourceSentence = '';
        for (let i = 0; i < chunk.items.length; i++) {
            const wText = chunk.items[i].span.textContent.trim();
            const after = chunk.items[i].afterText;
            if (i === wordStartIdx) {
                taggedSentence += '<b>';
                htmlSourceSentence += '<span class="source-word-highlight">';
            }
            taggedSentence += wText;
            htmlSourceSentence += this.escapeHtml(wText);
            if (i === wordEndIdx) {
                taggedSentence += '</b>';
                htmlSourceSentence += '</span>';
            }
            taggedSentence += after;
            htmlSourceSentence += this.escapeHtml(after);
        }

        return {
            plainSentence: chunk.text,
            taggedSentence: taggedSentence.trim(),
            htmlSourceSentence: htmlSourceSentence.trim(),
            fullWord: fullWord.replace(/^[^\p{L}]+|[^\p{L}]+$/gu, '') || fullWord,
            wordSpans,
            sentenceSpans: chunk.spans || []
        };
    }

    handleWordClick(e) {
        // If the user was dragging to select multiple words/sentences, don't trigger word-click
        const selection = window.getSelection();
        if (selection && selection.toString().trim().split(/\s+/).length > 1) {
            return;
        }

        const wordSpan = e.target.closest('.reader-word');
        if (!wordSpan) return;

        const sentenceData = this.getSentenceDataForWord(wordSpan);
        const rawWord = (sentenceData && sentenceData.fullWord) || wordSpan.dataset.word || wordSpan.textContent;
        const cleanWord = rawWord.replace(/^[^\p{L}]+|[^\p{L}]+$/gu, '');
        if (!cleanWord) return;

        // Clear previous active word & sentence styles
        this.dom.bodyContent.querySelectorAll('.active-word, .active-sentence').forEach(el => {
            el.classList.remove('active-word', 'active-sentence');
        });
        if (sentenceData && sentenceData.sentenceSpans) {
            sentenceData.sentenceSpans.forEach(s => s.classList.add('active-sentence'));
        }
        if (sentenceData && sentenceData.wordSpans) {
            sentenceData.wordSpans.forEach(s => s.classList.add('active-word'));
        } else {
            wordSpan.classList.add('active-word');
        }

        // Show right-side translation panel
        this.activePopupTarget = wordSpan;
        this.isSelectingSentence = false;

        // If Voice Read-Aloud is active, immediately start / jump voice reading from clicked word
        if (this.isVoiceReading) {
            this.startVoiceReadingFromWord(wordSpan);
        }

        // Check if word is inside a link (prevent default navigation in books)
        const linkParent = wordSpan.closest('a');
        if (linkParent) {
            e.preventDefault();
        }
        let wikiTopic = null;
        if (linkParent && this.currentBook && this.currentBook.isWebArticle) {
            const href = linkParent.getAttribute('href');
            if (href && (href.includes('/wiki/') || href.startsWith('./'))) {
                const topic = href.replace(/^.*\/wiki\//, '').replace(/^\.\//, '');
                wikiTopic = decodeURIComponent(topic).replace(/_/g, ' ');
            }
        }

        this.showTranslationPopup({
            type: 'word',
            text: cleanWord,
            targetEl: wordSpan,
            targetRect: wordSpan.getBoundingClientRect(),
            contextSentence: sentenceData ? sentenceData.plainSentence : this.getSentenceAroundElement(wordSpan),
            sentenceData,
            wikiTopic: wikiTopic
        });
    }

    handleTextSelection() {
        const selection = window.getSelection();
        if (!selection || selection.isCollapsed) return;

        const selectedText = selection.toString().trim();
        // Trigger sentence translation only if length > 1 word or > 12 characters
        const words = selectedText.split(/\s+/);
        if (words.length <= 1 && selectedText.length < 15) {
            return;
        }

        // Check if selection is within the reader body
        const range = selection.getRangeAt(0);
        if (!this.dom.bodyContent.contains(range.commonAncestorContainer)) {
            return;
        }

        const rect = range.getBoundingClientRect();
        if (rect.width === 0 && rect.height === 0) return;

        this.activePopupTarget = null;
        this.isSelectingSentence = true;

        this.showTranslationPopup({
            type: 'sentence',
            text: selectedText,
            targetEl: null,
            targetRect: rect,
            contextSentence: ''
        });
    }

    getSentenceAroundElement(el) {
        const paragraph = el.closest('p');
        if (!paragraph) return '';
        const fullText = paragraph.textContent;
        const word = el.textContent;
        const idx = fullText.indexOf(word);
        if (idx === -1) return '';

        // Extract surrounding sentence
        const before = fullText.substring(0, idx);
        const after = fullText.substring(idx + word.length);
        const startSentence = Math.max(before.lastIndexOf('. '), before.lastIndexOf('! '), before.lastIndexOf('? '));
        const endSentence = after.search(/[.!?]/);

        const sStart = startSentence !== -1 ? startSentence + 2 : 0;
        const sEnd = endSentence !== -1 ? idx + word.length + endSentence + 1 : fullText.length;

        return fullText.substring(sStart, sEnd).trim();
    }

    handleDocumentClick(e) {
        // If click is inside the popup or on an interactive trigger, don't close
        if (this.dom.popup && this.dom.popup.contains(e.target)) return;
        if (e.target.closest('.reader-word') || e.target.closest('.reader-icon-btn')) return;

        // If clicking outside, hide popup
        this.hidePopup();
    }

    handleScroll() {
        this.updateProgressBar();
        // Reposition active popup on scroll if open
        if (this.dom.popup && this.dom.popup.style.display === 'flex') {
            this.repositionPopup();
        }
        if (this.currentUser && this.currentBook) {
            this.scheduleAutoSaveProgress();
        }
    }

    updateProgressBar() {
        if (!this.dom.progressBar) return;
        const scrollH = document.documentElement.scrollHeight - window.innerHeight;
        const scrolled = scrollH > 0 ? (window.scrollY / scrollH) * 100 : 0;
        this.dom.progressBar.style.width = `${Math.min(100, Math.max(0, scrolled))}%`;
    }

    // =========================================================================
    // Translation Engine & Right-Side Sentence Translation Panel
    // =========================================================================

    decodeHtmlEntities(str) {
        if (!str) return '';
        return String(str)
            .replace(/\\u003c/gi, '<')
            .replace(/\\u003e/gi, '>')
            .replace(/&amp;/g, '&')
            .replace(/&lt;/g, '<')
            .replace(/&gt;/g, '>')
            .replace(/&quot;/g, '"')
            .replace(/&#39;/g, "'")
            .replace(/&apos;/g, "'")
            .replace(/&nbsp;/g, ' ');
    }

    async fetchEnglishDefinition(word) {
        const cleanWord = (word || '').trim().toLowerCase().replace(/^[^a-z]+|[^a-z]+$/g, '');
        if (!cleanWord) return null;

        const cacheKey = `en_def_${cleanWord}`;
        if (this.translationCache[cacheKey]) {
            return this.translationCache[cacheKey];
        }

        // Candidate forms to handle plurals / past tense / participles if exact word isn't found
        const candidates = [cleanWord];
        if (cleanWord.endsWith('ies') && cleanWord.length > 4) candidates.push(cleanWord.slice(0, -3) + 'y');
        if (cleanWord.endsWith('ied') && cleanWord.length > 4) candidates.push(cleanWord.slice(0, -3) + 'y');
        if (cleanWord.endsWith('es') && cleanWord.length > 3) candidates.push(cleanWord.slice(0, -2));
        if (cleanWord.endsWith('s') && cleanWord.length > 3) candidates.push(cleanWord.slice(0, -1));
        if (cleanWord.endsWith('ed') && cleanWord.length > 4) {
            candidates.push(cleanWord.slice(0, -2));
            candidates.push(cleanWord.slice(0, -1));
        }
        if (cleanWord.endsWith('ing') && cleanWord.length > 5) {
            candidates.push(cleanWord.slice(0, -3));
            candidates.push(cleanWord.slice(0, -3) + 'e');
        }

        const tried = new Set();
        for (const cand of candidates) {
            if (!cand || tried.has(cand)) continue;
            tried.add(cand);
            try {
                const res = await fetch(`https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(cand)}`);
                if (!res.ok) continue;
                const data = await res.json();
                if (!Array.isArray(data) || !data[0]) continue;

                const entry = data[0];
                const phonetic = entry.phonetic || (entry.phonetics || []).find(p => p.text)?.text || '';
                const definitions = [];
                (entry.meanings || []).forEach(meaning => {
                    const pos = meaning.partOfSpeech || '';
                    (meaning.definitions || []).slice(0, 2).forEach(d => {
                        if (d.definition && definitions.length < 3) {
                            definitions.push({
                                partOfSpeech: pos,
                                definition: d.definition,
                                example: d.example || ''
                            });
                        }
                    });
                });

                if (definitions.length > 0) {
                    const result = {
                        word: entry.word || cand,
                        phonetic,
                        definitions
                    };
                    this.cacheTranslation(cacheKey, result);
                    return result;
                }
            } catch (e) {
                console.warn('English dictionary lookup error:', e);
            }
        }

        return null;
    }

    async fetchWordDictionary(word, srcLang = 'de', targetLang = 'en') {
        const effectiveSrcLang = srcLang || 'de';
        const cleanWord = word.trim();
        const cacheKey = `dict_${effectiveSrcLang}_${targetLang}_${cleanWord.toLowerCase()}`;
        if (this.translationCache[cacheKey]) {
            const cached = this.translationCache[cacheKey];
            if (cached && cached.primary && cached.primary.toLowerCase() !== cleanWord.toLowerCase()) {
                return cached;
            }
        }

        const dictData = {
            primary: '',
            synonyms: []
        };

        try {
            const url = `https://clients5.google.com/translate_a/single?client=dict-chrome-ex&sl=${effectiveSrcLang}&tl=${targetLang}&dt=t&dt=bd&q=${encodeURIComponent(cleanWord)}`;
            const res = await fetch(url);
            if (res.ok) {
                const data = await res.json();
                if (data && data[0] && data[0][0] && typeof data[0][0][0] === 'string') {
                    dictData.primary = data[0][0][0].trim();
                }
                if (Array.isArray(data) && data.length > 1 && Array.isArray(data[1])) {
                    data[1].forEach(posGroup => {
                        if (Array.isArray(posGroup) && posGroup.length > 1 && Array.isArray(posGroup[1])) {
                            posGroup[1].forEach(syn => {
                                if (typeof syn === 'string' && syn.trim()) {
                                    dictData.synonyms.push(syn.trim());
                                }
                            });
                        }
                    });
                }
            }
        } catch (e) {
            console.warn('Error fetching word dictionary:', e);
        }

        if (!dictData.primary || dictData.primary.toLowerCase() === cleanWord.toLowerCase()) {
            dictData.primary = await this.translateText(cleanWord, effectiveSrcLang, targetLang);
        }

        dictData.synonyms = Array.from(new Set(dictData.synonyms));
        this.cacheTranslation(cacheKey, dictData);
        return dictData;
    }

    formatHighlightedSentenceTranslation(rawTranslatedSentence, fallbackWordMeaning = '', wordSynonyms = []) {
        if (!rawTranslatedSentence) return { html: '', inContextWord: '', cleanSentence: '' };

        let raw = String(rawTranslatedSentence)
            .replace(/\\u003c/gi, '<')
            .replace(/\\u003e/gi, '>');

        // 1. Tag Alignment check (<b>...</b> or <strong>...</strong>)
        const tagRegex = /<(?:b|strong)>([\s\S]*?)<\/(?:b|strong)>/i;
        const tagMatch = tagRegex.exec(raw);

        if (tagMatch && tagMatch[1]) {
            const inContextWord = this.decodeHtmlEntities(tagMatch[1].trim());
            const highlightedHtml = this.decodeHtmlEntities(
                raw.replace(/<(?:b|strong)>([\s\S]*?)<\/(?:b|strong)>/gi, (m, p1) => {
                    return `<mark class="translated-word-highlight">${this.escapeHtml(this.decodeHtmlEntities(p1.trim()))}</mark>`;
                })
            );
            const cleanSentence = this.decodeHtmlEntities(raw.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim());
            return {
                html: highlightedHtml,
                inContextWord: inContextWord,
                cleanSentence: cleanSentence
            };
        }

        // 2. Fallback: Tag was not preserved. Match against primary meaning + dictionary synonyms
        const cleanSentence = this.decodeHtmlEntities(raw.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim());
        const candidates = [fallbackWordMeaning, ...wordSynonyms].filter(Boolean);

        for (const cand of candidates) {
            const cleanCand = cand.replace(/^to\s+/i, '').trim();
            if (cleanCand.length < 2) continue;

            const escapedCand = cleanCand.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            // Check boundary match including standard English inflections (s, es, ed, d, ing, er, est)
            const regex = new RegExp(`(\\b${escapedCand}(?:s|es|ed|d|ing|er|est)?\\b)`, 'i');
            const match = cleanSentence.match(regex);
            if (match) {
                const matchedWord = match[1];
                const idx = match.index;
                const before = this.escapeHtml(cleanSentence.slice(0, idx));
                const middle = `<mark class="translated-word-highlight">${this.escapeHtml(matchedWord)}</mark>`;
                const after = this.escapeHtml(cleanSentence.slice(idx + matchedWord.length));
                return {
                    html: before + middle + after,
                    inContextWord: matchedWord,
                    cleanSentence: cleanSentence
                };
            }
        }

        // 3. Fallback: Return plain sentence
        return {
            html: this.escapeHtml(cleanSentence),
            inContextWord: fallbackWordMeaning || '',
            cleanSentence: cleanSentence
        };
    }

    async showTranslationPopup(data) {
        const { type, text, targetRect, contextSentence, sentenceData } = data;
        const srcLang = (this.currentBook && this.currentBook.language) ? this.currentBook.language.toLowerCase() : 'de';
        const targetLang = this.settings.targetLanguage || 'en';
        const isEnglishDefinitionMode = (srcLang === 'en' && targetLang.toLowerCase() === 'en');

        this.currentPopupData = {
            type,
            text,
            srcLang,
            targetLang,
            translation: '',
            contextSentence: contextSentence || '',
            targetRect
        };

        // Populate Panel Header
        if (this.dom.popupLangBadge) {
            if (isEnglishDefinitionMode) {
                this.dom.popupLangBadge.textContent = 'English Definition';
            } else {
                const displayTgt = targetLang.toLowerCase() === 'zh-cn' ? 'ZH' : targetLang.toUpperCase();
                this.dom.popupLangBadge.textContent = type === 'word'
                    ? `Translation (${srcLang.toUpperCase()} → ${displayTgt})`
                    : `Passage (${srcLang.toUpperCase()} → ${displayTgt})`;
            }
        }

        if (this.dom.popupOriginal) {
            this.dom.popupOriginal.textContent = type === 'word' ? text : 'Selected Passage';
        }

        if (this.dom.popupWordArrow) {
            this.dom.popupWordArrow.style.display = (type === 'word' && !isEnglishDefinitionMode) ? 'inline' : 'none';
        }

        if (this.dom.popupWordMeaning) {
            this.dom.popupWordMeaning.style.display = type === 'word' ? 'inline' : 'none';
            this.dom.popupWordMeaning.textContent = isEnglishDefinitionMode ? '' : '...';
        }

        if (this.dom.popupPreview) {
            if (type === 'word' && sentenceData && sentenceData.htmlSourceSentence) {
                this.dom.popupPreview.style.display = 'block';
                this.dom.popupPreview.innerHTML = sentenceData.htmlSourceSentence;
            } else if (type === 'sentence') {
                this.dom.popupPreview.style.display = 'block';
                this.dom.popupPreview.textContent = text;
            } else if (contextSentence) {
                this.dom.popupPreview.style.display = 'block';
                this.dom.popupPreview.textContent = contextSentence;
            } else {
                this.dom.popupPreview.style.display = 'none';
            }
        }

        // Show Loading State in translation box
        if (this.dom.popupTranslation) {
            this.dom.popupTranslation.innerHTML = `
                <div class="popup-loading">
                    <div class="popup-spinner"></div>
                    <span>${isEnglishDefinitionMode ? 'Looking up definition...' : 'Translating...'}</span>
                </div>
            `;
        }

        // Check if already saved in vocabulary
        this.updateSaveButtonState(text);

        // Open Right-Side Panel & Position alongside sentence
        this.dom.app?.classList.add('translation-panel-open');
        this.dom.popup.style.display = 'flex';
        this.repositionPopup();

        // Display Wikipedia Article jump button if clicked inside a wiki hyperlink
        let wikiBtn = this.dom.popup.querySelector('#popup-wiki-article-btn');
        if (data.wikiTopic) {
            if (!wikiBtn) {
                wikiBtn = document.createElement('button');
                wikiBtn.id = 'popup-wiki-article-btn';
                wikiBtn.className = 'popup-action-btn primary popup-wiki-jump-btn';
                this.dom.popup.appendChild(wikiBtn);
            }
            wikiBtn.style.display = 'inline-flex';
            wikiBtn.innerHTML = `<span>Read Wikipedia: "${data.wikiTopic}" →</span>`;
            wikiBtn.onclick = (e) => {
                e.stopPropagation();
                this.hidePopup();
                this.loadWikipediaArticle(data.wikiTopic, srcLang);
            };
        } else if (wikiBtn) {
            wikiBtn.style.display = 'none';
        }

        if (isEnglishDefinitionMode) {
            if (type === 'word') {
                const defResult = await this.fetchEnglishDefinition(text);
                if (!this.currentPopupData || this.currentPopupData.text !== text) return;

                if (defResult && defResult.definitions && defResult.definitions.length > 0) {
                    const primaryDef = defResult.definitions[0].definition;
                    this.currentPopupData.translation = primaryDef;
                    this.currentPopupData.sentenceTranslation = primaryDef;

                    if (this.dom.popupWordMeaning) {
                        const metaParts = [];
                        if (defResult.phonetic) metaParts.push(defResult.phonetic);
                        if (defResult.definitions[0].partOfSpeech) metaParts.push(defResult.definitions[0].partOfSpeech);
                        this.dom.popupWordMeaning.textContent = metaParts.join(' · ');
                    }

                    if (this.dom.popupTranslation) {
                        this.dom.popupTranslation.innerHTML = `
                            <div class="popup-def-list">
                                ${defResult.definitions.map(d => `
                                    <div class="popup-def-item">
                                        ${d.partOfSpeech ? `<span class="popup-def-pos">${this.escapeHtml(d.partOfSpeech)}</span>` : ''}
                                        <span class="popup-def-text">${this.escapeHtml(d.definition)}</span>
                                        ${d.example ? `<span class="popup-def-example">"${this.escapeHtml(d.example)}"</span>` : ''}
                                    </div>
                                `).join('')}
                            </div>
                        `;
                    }
                } else {
                    const fallbackMsg = 'No English definition found for this word.';
                    this.currentPopupData.translation = fallbackMsg;
                    if (this.dom.popupTranslation) {
                        this.dom.popupTranslation.textContent = fallbackMsg;
                    }
                }
            } else {
                const msg = 'Click any single word to see its English definition, or change "Translate To" in Settings (Aa) to translate passages into another language.';
                this.currentPopupData.translation = msg;
                if (this.dom.popupTranslation) {
                    this.dom.popupTranslation.textContent = msg;
                }
            }
        } else if (type === 'word') {
            const taggedQuery = (sentenceData && (sentenceData.taggedSentence || sentenceData.markedSentence)) || `<b>${text}</b>`;
            const [rawSentenceTrans, dictResult] = await Promise.all([
                this.translateText(taggedQuery, srcLang, targetLang, true),
                this.fetchWordDictionary(text, srcLang, targetLang)
            ]);

            // Ensure user hasn't clicked a different word while awaiting
            if (!this.currentPopupData || this.currentPopupData.text !== text) return;

            const primaryLiteral = dictResult.primary || '';
            const synonyms = dictResult.synonyms || [];
            const formatted = this.formatHighlightedSentenceTranslation(rawSentenceTrans, primaryLiteral, synonyms);
            const inContextMeaning = formatted.inContextWord || primaryLiteral;

            this.currentPopupData.translation = inContextMeaning;
            this.currentPopupData.literalTranslation = primaryLiteral;
            this.currentPopupData.sentenceTranslation = formatted.cleanSentence;

            if (this.dom.popupWordMeaning) {
                const normContext = inContextMeaning.toLowerCase().replace(/[^a-z0-9]/g, '');
                const normLiteral = primaryLiteral.toLowerCase().replace(/[^a-z0-9]/g, '');
                const isDifferent = normContext && normLiteral &&
                    normContext !== normLiteral &&
                    !normLiteral.startsWith(normContext.slice(0, 4)) &&
                    !normContext.startsWith(normLiteral.slice(0, 4));

                if (isDifferent) {
                    this.dom.popupWordMeaning.innerHTML = `
                        <span class="popup-context-meaning">${this.escapeHtml(inContextMeaning)}</span>
                        <span class="popup-literal-meaning">(${this.escapeHtml(primaryLiteral)})</span>
                    `;
                } else {
                    this.dom.popupWordMeaning.textContent = inContextMeaning || primaryLiteral;
                }
            }

            if (this.dom.popupTranslation) {
                this.dom.popupTranslation.innerHTML = formatted.html;
            }
        } else {
            const translation = await this.translateText(text, srcLang, targetLang);
            if (!this.currentPopupData || this.currentPopupData.text !== text) return;

            this.currentPopupData.translation = translation;
            if (this.dom.popupTranslation) {
                this.dom.popupTranslation.textContent = translation;
            }
        }

        // Reposition smoothly after translation content resolves
        requestAnimationFrame(() => this.repositionPopup());
    }

    async translateText(text, srcLang = 'de', targetLang = 'en', isHtml = false) {
        if (!srcLang) {
            srcLang = 'de';
        }
        if (srcLang.toLowerCase() === targetLang.toLowerCase()) {
            return text.replace(/<[^>]+>/g, '');
        }
        const cleanKey = text.toLowerCase().trim();
        const cacheKey = `${srcLang}_${targetLang}_${cleanKey}`;

        // 1. Check in-memory / local storage cache (v3)
        if (this.translationCache[cacheKey]) {
            const cachedVal = this.translationCache[cacheKey];
            // If cached value was an untranslated echo of the source word, invalidate it
            if (typeof cachedVal === 'string' && cachedVal.toLowerCase() !== cleanKey) {
                return cachedVal;
            }
        }

        // Helper: returns true only if the result is valid and NOT an identical echo
        const isValidTranslation = (cand) => {
            if (!cand || typeof cand !== 'string') return false;
            const trimmed = cand.trim();
            if (!trimmed) return false;
            // Reject if the result is just the input word repeated
            if (trimmed.toLowerCase() === cleanKey && cleanKey.length > 2) {
                return false;
            }
            return true;
        };

        const containsHtml = isHtml || /<[a-z][\s\S]*>/i.test(text);
        const formatParam = containsHtml ? '&format=html' : '';

        // 2. Primary Engine: Google Official Chrome Dictionary API (clients5.google.com)
        // High availability, ultra-fast, 100% accurate neural translations, tag-aligned
        try {
            const chromeApiUrl = `https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=${srcLang}&tl=${targetLang}${formatParam}&q=${encodeURIComponent(text)}`;
            const res = await fetch(chromeApiUrl);
            if (res.ok) {
                const data = await res.json();
                let trans = null;
                if (Array.isArray(data) && data[0]) {
                    trans = Array.isArray(data[0]) ? data[0][0] : data[0];
                }
                if (isValidTranslation(trans)) {
                    const cleanTrans = trans.trim();
                    this.cacheTranslation(cacheKey, cleanTrans);
                    return cleanTrans;
                }
            }
        } catch (e) {
            console.warn('Google clients5 API error, trying secondary Google GTX:', e);
        }

        // 3. Secondary Engine: Google Translate GTX endpoint (translate.googleapis.com)
        try {
            const googleUrl = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${srcLang}&tl=${targetLang}&dt=t&dt=bd${formatParam}&q=${encodeURIComponent(text)}`;
            const gRes = await fetch(googleUrl);
            if (gRes.ok) {
                const gData = await gRes.json();
                if (gData && gData[0]) {
                    const trans = gData[0].map(item => item[0]).filter(Boolean).join('');
                    if (isValidTranslation(trans)) {
                        const cleanTrans = trans.trim();
                        this.cacheTranslation(cacheKey, cleanTrans);
                        return cleanTrans;
                    }
                }
            }
        } catch (e) {
            console.warn('Google Translate GTX error, checking dictionary & fallbacks:', e);
        }

        // 4. High-frequency offline dictionary fallback for common German -> English words (0ms)
        if (srcLang === 'de' && targetLang === 'en' && !cleanKey.includes(' ') && this.offlineDict[cleanKey]) {
            const entry = this.offlineDict[cleanKey];
            const result = entry.t;
            if (isValidTranslation(result)) {
                this.cacheTranslation(cacheKey, result);
                return result;
            }
        }

        // 5. Tertiary fallback: MyMemory (crowdsourced memory, filtered for quality)
        try {
            const myMemoryUrl = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(text)}&langpair=${srcLang}|${targetLang}`;
            const res = await fetch(myMemoryUrl);
            if (res.ok) {
                const data = await res.json();
                if (data.responseData && data.responseData.translatedText) {
                    const trans = data.responseData.translatedText.trim();
                    // Reject weirdly long crowdsourced text or identical echo for single words
                    if (isValidTranslation(trans) && !(cleanKey.split(' ').length === 1 && (trans.includes(',') || trans.split(' ').length > 3))) {
                        this.cacheTranslation(cacheKey, trans);
                        return trans;
                    }
                }
            }
        } catch (e) {
            console.warn('MyMemory fallback error:', e);
        }

        // 6. Quaternary fallback: Lingva Translate public API (only if not echoing)
        try {
            const lingvaUrl = `https://lingva.ml/api/v1/${srcLang}/${targetLang}/${encodeURIComponent(text)}`;
            const lRes = await fetch(lingvaUrl);
            if (lRes.ok) {
                const lData = await lRes.json();
                if (lData && isValidTranslation(lData.translation)) {
                    const cleanTrans = lData.translation.trim();
                    this.cacheTranslation(cacheKey, cleanTrans);
                    return cleanTrans;
                }
            }
        } catch (e) {
            console.warn('Lingva translation fallback error:', e);
        }

        // 7. Offline placeholder if all network requests fail
        return `[Translation unavailable offline]`;
    }

    cacheTranslation(key, value) {
        this.translationCache[key] = value;
        try {
            localStorage.setItem('reading_trans_cache_v3', JSON.stringify(this.translationCache));
        } catch (e) {
            // storage quota full
        }
    }

    loadTranslationCache() {
        try {
            // Purge legacy caches which stored crowdsourced or echoed words (e.g. "morgens" -> "morgens")
            localStorage.removeItem('reading_trans_cache');
            localStorage.removeItem('reading_trans_cache_v2');

            const cached = localStorage.getItem('reading_trans_cache_v3');
            if (cached) {
                this.translationCache = JSON.parse(cached);
            }
        } catch (e) {
            this.translationCache = {};
        }
    }

    // =========================================================================
    // Right-Side Translation Panel Positioning
    // =========================================================================

    positionPopupAboveRect(targetRect) {
        if (!this.dom.popup) return;

        const popup = this.dom.popup;
        const popupW = popup.offsetWidth || 340;
        const popupH = popup.offsetHeight || 220;

        // On mobile / narrow tablets (< 900px), CSS docks the panel cleanly at the bottom
        if (window.innerWidth < 900) {
            popup.style.left = '';
            popup.style.right = '';
            popup.style.top = '';
            return;
        }

        // Place on the right side of the book page column, never overlapping the text
        const wrapRect = this.dom.contentWrap ? this.dom.contentWrap.getBoundingClientRect() : null;
        const margin = 16;
        let left = window.innerWidth - popupW - 24;

        if (wrapRect) {
            const desiredLeft = wrapRect.right + 20;
            if (desiredLeft + popupW + margin <= window.innerWidth) {
                left = desiredLeft;
            } else {
                left = Math.max(wrapRect.right + 12, window.innerWidth - popupW - margin);
            }
        }

        // Align vertically with the clicked word/sentence, clamped within the viewport
        let top = targetRect ? (targetRect.top - 16) : 88;
        const minTop = 74;
        const maxTop = Math.max(minTop, window.innerHeight - popupH - 24);
        top = Math.max(minTop, Math.min(maxTop, top));

        popup.style.right = 'auto';
        popup.style.left = `${Math.round(left)}px`;
        popup.style.top = `${Math.round(top)}px`;
    }

    repositionPopup() {
        if (!this.dom.popup || this.dom.popup.style.display !== 'flex') return;
        if (this.activePopupTarget) {
            const rect = this.activePopupTarget.getBoundingClientRect();
            this.positionPopupAboveRect(rect);
        } else if (this.currentPopupData && this.currentPopupData.targetRect) {
            this.positionPopupAboveRect(this.currentPopupData.targetRect);
        }
    }

    hidePopup() {
        if (this.dom.popup) {
            this.dom.popup.style.display = 'none';
        }
        this.dom.app?.classList.remove('translation-panel-open');
        if (this.dom.bodyContent) {
            this.dom.bodyContent.querySelectorAll('.active-word, .active-sentence').forEach(el => {
                el.classList.remove('active-word', 'active-sentence');
            });
        }
        this.activePopupTarget = null;
        this.currentPopupData = null;
    }

    // =========================================================================
    // Speech Synthesis (Audio Pronunciation)
    // =========================================================================

    speakText(text, lang = 'de') {
        const cleanText = text.trim();
        if (!cleanText) return;

        const langMap = {
            'de': 'de',
            'fr': 'fr',
            'es': 'es',
            'it': 'it',
            'en': 'en',
            'ru': 'ru',
            'ja': 'ja'
        };
        const voiceLang = langMap[lang] || 'de';

        // 1. Google Official TTS Audio (Natural human pronunciation across all browsers: Safari, Chrome, iOS)
        try {
            const googleTtsUrl = `https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=${voiceLang}&q=${encodeURIComponent(cleanText)}`;
            const audio = new Audio(googleTtsUrl);
            audio.playbackRate = 0.95;
            const playPromise = audio.play();
            if (playPromise !== undefined) {
                playPromise.then(() => {
                    this.showToast(`Pronouncing: "${cleanText.substring(0, 25)}"`);
                }).catch(err => {
                    console.warn('Google TTS play error, falling back to Web Speech API:', err);
                    this.speakWebSpeech(cleanText, voiceLang);
                });
                return;
            }
        } catch (e) {
            console.warn('Google TTS initialization error, falling back to Web Speech API:', e);
        }

        this.speakWebSpeech(cleanText, voiceLang);
    }

    speakWebSpeech(cleanText, lang) {
        if (!window.speechSynthesis) {
            this.showToast('Speech synthesis not supported on this browser');
            return;
        }

        window.speechSynthesis.cancel(); // Stop any previous utterance

        const utterance = new SpeechSynthesisUtterance(cleanText);
        const fullLangMap = {
            'de': 'de-DE',
            'fr': 'fr-FR',
            'es': 'es-ES',
            'it': 'it-IT',
            'en': 'en-US'
        };
        utterance.lang = fullLangMap[lang] || 'de-DE';
        utterance.rate = 0.9;

        // Prioritize natural / Siri / Google voices over legacy robotic compact voices
        const voices = window.speechSynthesis.getVoices();
        const langVoices = voices.filter(v => v.lang.startsWith(utterance.lang.substring(0, 2)));
        const bestVoice = langVoices.find(v => !v.name.includes('Compact') && (v.name.includes('Google') || v.name.includes('Siri') || v.name.includes('Premium') || v.name.includes('Natural') || v.name.includes('Enhanced'))) || langVoices[0];
        if (bestVoice) utterance.voice = bestVoice;

        window.speechSynthesis.speak(utterance);
        this.showToast(`Pronouncing: "${cleanText.substring(0, 25)}..."`);
    }

    // =========================================================================
    // Continuous Voice Read-Aloud & Audio Book Engine (Google Voice)
    // =========================================================================

    initVoiceSystem() {
        this.loadAvailableVoices();
        if (window.speechSynthesis) {
            window.speechSynthesis.onvoiceschanged = () => {
                this.loadAvailableVoices();
                this.updateVoiceLanguageBadge();
            };
        }
    }

    loadAvailableVoices() {
        if (!window.speechSynthesis) return;
        this.availableVoices = window.speechSynthesis.getVoices() || [];
    }

    getVoiceForLanguage(lang = 'de') {
        if (!window.speechSynthesis) return null;
        if (!this.availableVoices || !this.availableVoices.length) {
            this.loadAvailableVoices();
        }
        const voices = this.availableVoices;
        if (!voices || !voices.length) return null;

        const langPrefix = (lang || 'de').toLowerCase().substring(0, 2);

        // 1. Official Google Voice for the language (e.g. "Google Deutsch", "Google US English", "Google français")
        const googleVoice = voices.find(v => v.lang.toLowerCase().startsWith(langPrefix) && v.name.toLowerCase().includes('google'));
        if (googleVoice) return googleVoice;

        // 2. High-quality neural / natural / Siri / enhanced voice
        const naturalVoice = voices.find(v => 
            v.lang.toLowerCase().startsWith(langPrefix) && 
            !v.name.includes('Compact') &&
            (v.name.includes('Natural') || v.name.includes('Enhanced') || v.name.includes('Premium') || v.name.includes('Siri') || v.name.includes('Online'))
        );
        if (naturalVoice) return naturalVoice;

        // 3. Any voice matching language code
        const langVoice = voices.find(v => v.lang.toLowerCase().startsWith(langPrefix));
        if (langVoice) return langVoice;

        return voices[0] || null;
    }

    openVoicePlayer() {
        if (this.dom.voicePlayer) {
            this.dom.voicePlayer.style.display = 'block';
        }
        this.dom.app?.classList.add('voice-mode-active');
        this.updateVoiceSpeedUI();
        this.updateVoiceLanguageBadge();
    }

    closeVoicePlayer() {
        this.stopVoiceReading();
        if (this.dom.voicePlayer) {
            this.dom.voicePlayer.style.display = 'none';
        }
        this.dom.app?.classList.remove('voice-mode-active');
    }

    toggleVoicePlayer() {
        const isHidden = !this.dom.voicePlayer || this.dom.voicePlayer.style.display === 'none';
        if (isHidden) {
            this.openVoicePlayer();
            if (!this.isVoiceReading) {
                const visibleWord = this.findFirstVisibleWord();
                if (visibleWord) {
                    this.startVoiceReadingFromWord(visibleWord);
                } else {
                    this.startVoiceReading(0, 0);
                }
            }
        } else {
            this.toggleVoicePlayPause();
        }
    }

    findFirstVisibleWord() {
        if (!this.dom.bodyContent) return null;
        const words = this.dom.bodyContent.querySelectorAll('.reader-word');
        const viewTop = window.scrollY + 120;
        for (const w of words) {
            const rect = w.getBoundingClientRect();
            if (rect.top + window.scrollY >= viewTop) {
                return w;
            }
        }
        return words[0] || null;
    }

    updateVoiceLanguageBadge() {
        const lang = this.currentBook ? (this.currentBook.language || 'de') : 'de';
        if (this.dom.voiceLangSelect) {
            this.dom.voiceLangSelect.value = lang.toLowerCase();
        }
        if (!this.dom.voiceLangBadge) return;
        const voice = this.getVoiceForLanguage(lang);
        let voiceLabel = 'Google Voice';
        if (voice && voice.name) {
            voiceLabel = voice.name.replace(/^(Microsoft\s+|Apple\s+)/i, '');
            if (voiceLabel.length > 20) voiceLabel = voiceLabel.substring(0, 18) + '…';
        }
        this.dom.voiceLangBadge.textContent = `${lang.toUpperCase()} • ${voiceLabel}`;
    }

    buildSpeechChunks() {
        if (!this.dom.bodyContent) return [];
        const words = Array.from(this.dom.bodyContent.querySelectorAll('.reader-word'));
        if (!words.length) return [];

        const abbrSet = new Set([
            'dr', 'mr', 'mrs', 'ms', 'prof', 'st', 'nr', 'no', 'ca',
            'usw', 'dergl', 'dgl', 'bzw', 'sog', 'evtl', 'inkl', 'vgl',
            'etc', 'fig', 'bd', 'abs', 'kap', 'str'
        ]);

        const getBlockAncestor = (el) => {
            return el.closest('p, h1, h2, h3, h4, h5, h6, li, blockquote, figcaption, td, th, .chapter-header') || this.dom.bodyContent;
        };

        const cleanBetweenText = (raw) => {
            // Convert all HTML source newlines/tabs into spaces and strip decorative quote marks
            return raw
                .replace(/[\r\n\t]+/g, ' ')
                .replace(/[„“”»«‹›"]/g, '')
                .replace(/\s+/g, ' ');
        };

        const chunks = [];
        let currentItems = [];
        const range = document.createRange();

        for (let i = 0; i < words.length; i++) {
            const span = words[i];
            const word = span.textContent.trim();
            if (!word) continue;

            const currentBlock = getBlockAncestor(span);
            const nextSpan = i < words.length - 1 ? words[i + 1] : null;
            const nextBlock = nextSpan ? getBlockAncestor(nextSpan) : null;

            const isBlockEnd = !nextSpan || (currentBlock !== nextBlock);
            let betweenRaw = '';

            try {
                if (!isBlockEnd && nextSpan) {
                    range.setStartAfter(span);
                    range.setEndBefore(nextSpan);
                    betweenRaw = range.toString();
                } else if (currentBlock) {
                    range.setStartAfter(span);
                    range.setEnd(currentBlock, currentBlock.childNodes.length);
                    betweenRaw = range.toString();
                }
            } catch (e) {
                betweenRaw = ' ';
            }

            const cleanedBetween = cleanBetweenText(betweenRaw);

            let isSentenceEnd = false;
            let afterText = ' ';

            if (isBlockEnd) {
                isSentenceEnd = true;
                const endPunctMatch = cleanedBetween.match(/([.!?…]+)/);
                afterText = endPunctMatch ? endPunctMatch[1] : '.';
            } else if (betweenRaw === '') {
                // Directly adjacent spans with no whitespace (e.g., dropcap <span..>E</span>s)
                afterText = '';
            } else {
                // Check for real sentence-ending punctuation (. ! ? …) — never split on \n line wraps!
                const hasEndPunct = /[.!?…]/.test(cleanedBetween);
                if (hasEndPunct) {
                    const isOnlyPeriod = !/[!?…]/.test(cleanedBetween);
                    const lowerWord = word.toLowerCase();
                    const isAbbreviation = isOnlyPeriod && (
                        /^\d+$/.test(word) ||
                        /^[A-Za-zÄÖÜäöüß]$/.test(word) ||
                        abbrSet.has(lowerWord)
                    );

                    if (!isAbbreviation) {
                        isSentenceEnd = true;
                        const punctMatch = cleanedBetween.match(/([.!?…]+)/);
                        afterText = punctMatch ? punctMatch[1] : '.';
                    } else {
                        afterText = '. ';
                    }
                } else {
                    // Preserve inline prosody punctuation (, ; : — –) so TTS pauses naturally at clauses
                    const inlinePunctMatch = cleanedBetween.match(/([,;:—–-]+)/);
                    if (inlinePunctMatch) {
                        const punct = inlinePunctMatch[1];
                        if (punct === '-' && !/\s/.test(betweenRaw)) {
                            afterText = '-';
                        } else {
                            afterText = `${punct} `;
                        }
                    } else {
                        afterText = ' ';
                    }

                    // Only split very long sentences (>= 35 words) at a major clause boundary (; or :)
                    if (currentItems.length >= 35 && /[;:]/.test(cleanedBetween)) {
                        isSentenceEnd = true;
                    }
                }
            }

            currentItems.push({ span, afterText });

            if (isSentenceEnd && currentItems.length > 0) {
                const spans = currentItems.map(item => item.span);
                const fullText = currentItems.map(item => item.span.textContent.trim() + item.afterText).join('').trim();
                chunks.push({
                    items: currentItems,
                    spans: spans,
                    text: fullText,
                    firstWordIndex: i - currentItems.length + 1,
                    lastWordIndex: i
                });
                currentItems = [];
            }
        }

        if (currentItems.length > 0) {
            const spans = currentItems.map(item => item.span);
            const fullText = currentItems.map(item => item.span.textContent.trim() + item.afterText).join('').trim();
            chunks.push({
                items: currentItems,
                spans: spans,
                text: fullText,
                firstWordIndex: words.length - currentItems.length,
                lastWordIndex: words.length - 1
            });
        }

        return chunks;
    }

    startVoiceReadingFromWord(wordSpan) {
        if (!wordSpan) return;
        this.openVoicePlayer();
        this.voiceChunks = this.buildSpeechChunks();
        if (!this.voiceChunks.length) {
            this.showToast('No readable text found');
            return;
        }

        // Find which chunk contains this wordSpan
        let targetChunkIdx = -1;
        let targetWordIdxInChunk = -1;
        for (let c = 0; c < this.voiceChunks.length; c++) {
            const idx = this.voiceChunks[c].spans.indexOf(wordSpan);
            if (idx !== -1) {
                targetChunkIdx = c;
                targetWordIdxInChunk = idx;
                break;
            }
        }

        if (targetChunkIdx === -1) {
            targetChunkIdx = 0;
            targetWordIdxInChunk = 0;
        }

        this.startVoiceReading(targetChunkIdx, targetWordIdxInChunk);
    }

    startVoiceReading(chunkIndex = 0, wordIndexInChunk = 0) {
        this.stopCurrentVoiceAudio();
        this.isVoiceReading = true;
        this.isVoicePaused = false;

        if (!this.voiceChunks || !this.voiceChunks.length) {
            this.voiceChunks = this.buildSpeechChunks();
        }

        this.currentChunkIndex = Math.max(0, Math.min(chunkIndex, this.voiceChunks.length - 1));
        this.updateVoicePlayerUIState(true);
        this.playVoiceChunk(this.currentChunkIndex, wordIndexInChunk);
    }

    playVoiceChunk(chunkIndex, startWordIndex = 0) {
        if (!this.isVoiceReading || this.isVoicePaused) return;

        clearTimeout(this._nextChunkTimer);

        // Check if finished all chunks in chapter
        if (chunkIndex >= this.voiceChunks.length) {
            if (this.currentBook && this.currentChapterIndex < this.currentBook.chapters.length - 1) {
                this.showToast('Chapter completed. Advancing to next chapter...');
                this.nextChapter();
                setTimeout(() => {
                    this.voiceChunks = this.buildSpeechChunks();
                    this.playVoiceChunk(0, 0);
                }, 900);
            } else {
                this.showToast('Finished reading book.');
                this.stopVoiceReading();
            }
            return;
        }

        this.currentChunkIndex = chunkIndex;
        const chunk = this.voiceChunks[chunkIndex];

        // If starting on the second part of a split word (e.g. dropcap "E" + "s"), step back to include the first letter
        while (startWordIndex > 0 && chunk.items?.[startWordIndex - 1]?.afterText === '') {
            startWordIndex--;
        }

        const activeItems = chunk.items
            ? (startWordIndex > 0 ? chunk.items.slice(startWordIndex) : chunk.items)
            : (startWordIndex > 0 ? chunk.spans.slice(startWordIndex) : chunk.spans).map(span => ({ span, afterText: ' ' }));
        const activeSpans = activeItems.map(item => item.span);

        if (!activeSpans || !activeSpans.length) {
            this.playVoiceChunk(chunkIndex + 1, 0);
            return;
        }

        // Highlight full sentence
        this.clearVoiceHighlights();
        chunk.spans.forEach(s => s.classList.add('reading-current-sentence'));

        // Scroll active sentence into view smoothly
        activeSpans[0].scrollIntoView({ behavior: 'smooth', block: 'nearest' });

        // Highlight first word of the sentence being read
        this.highlightActiveWord(activeSpans[0]);

        // Reconstruct exact sentence text preserving all inline commas, semicolons, colons, dashes, and final punctuation
        const textToRead = activeItems
            .map(item => item.span.textContent.trim() + item.afterText)
            .join('')
            .trim();

        if (this.dom.voiceTextPreview) {
            this.dom.voiceTextPreview.textContent = textToRead;
        }

        const lang = this.currentBook ? (this.currentBook.language || 'de') : 'de';

        this.playChunkWebSpeech(chunk, textToRead, chunkIndex, lang);
    }

    playChunkWebSpeech(chunk, textToRead, chunkIndex, lang) {
        if (!window.speechSynthesis) {
            this.showToast('Speech synthesis not supported');
            return;
        }

        // Stop any currently playing audio/speech without triggering erroneous advance
        this._isCancelingForNewChunk = true;
        window.speechSynthesis.cancel();
        this._isCancelingForNewChunk = false;

        const utterance = new SpeechSynthesisUtterance(textToRead);
        const fullLangMap = {
            'de': 'de-DE',
            'fr': 'fr-FR',
            'es': 'es-ES',
            'it': 'it-IT',
            'en': 'en-US',
            'ru': 'ru-RU',
            'ja': 'ja-JP'
        };
        utterance.lang = fullLangMap[lang] || 'de-DE';
        
        // Exact calibrated speech rate
        utterance.rate = Math.max(0.5, Math.min(2.0, this.voiceSpeed));
        utterance.pitch = 1.0;

        // Select best Google or natural voice
        const voice = this.getVoiceForLanguage(lang);
        if (voice) {
            utterance.voice = voice;
        }

        utterance.onend = () => {
            this.stopSpeechKeepAlive();
            if (this.currentActiveWordSpan) {
                this.currentActiveWordSpan.classList.remove('reading-current-word');
                this.currentActiveWordSpan = null;
            }
            if (this.isVoiceReading && !this.isVoicePaused) {
                // Smooth natural transition to next sentence
                clearTimeout(this._nextChunkTimer);
                this._nextChunkTimer = setTimeout(() => {
                    if (this.isVoiceReading && !this.isVoicePaused) {
                        this.playVoiceChunk(chunkIndex + 1, 0);
                    }
                }, 80);
            }
        };

        utterance.onerror = (err) => {
            this.stopSpeechKeepAlive();
            // CRITICAL: If utterance was canceled or interrupted because user paused, stopped, or jumped,
            // NEVER advance to next chunk!
            if (err.error === 'interrupted' || err.error === 'canceled' || this._isCancelingForNewChunk) {
                return;
            }
            console.warn('SpeechSynthesis error:', err.error);
            if (this.isVoiceReading && !this.isVoicePaused) {
                clearTimeout(this._nextChunkTimer);
                this._nextChunkTimer = setTimeout(() => {
                    if (this.isVoiceReading && !this.isVoicePaused) {
                        this.playVoiceChunk(chunkIndex + 1, 0);
                    }
                }, 350);
            }
        };

        this.currentVoiceUtterance = utterance;
        this.startSpeechKeepAlive();
        window.speechSynthesis.speak(utterance);
    }

    startSpeechKeepAlive() {
        this.stopSpeechKeepAlive();
        // Only trigger keep-alive on very long utterances (>14s) so normal sentences are never interrupted mid-word
        this._speechKeepAlive = setInterval(() => {
            if (window.speechSynthesis && window.speechSynthesis.speaking && !window.speechSynthesis.paused) {
                window.speechSynthesis.pause();
                window.speechSynthesis.resume();
            }
        }, 14000);
    }

    stopSpeechKeepAlive() {
        if (this._speechKeepAlive) {
            clearInterval(this._speechKeepAlive);
            this._speechKeepAlive = null;
        }
    }

    highlightActiveWord(span) {
        if (!span) return;
        if (this.currentActiveWordSpan === span) return;
        if (this.currentActiveWordSpan) {
            this.currentActiveWordSpan.classList.remove('reading-current-word');
        }
        this.currentActiveWordSpan = span;
        span.classList.add('reading-current-word');
        span.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }

    pauseVoiceReading() {
        this.isVoicePaused = true;
        clearTimeout(this._nextChunkTimer);
        this.stopSpeechKeepAlive();

        if (window.speechSynthesis) {
            window.speechSynthesis.pause();
        }
        if (this.currentVoiceAudio) {
            this.currentVoiceAudio.pause();
        }

        this.updateVoicePlayerUIState(false);
        if (this.dom.voiceStatusText) {
            this.dom.voiceStatusText.textContent = 'Paused';
        }
    }

    resumeVoiceReading() {
        if (!this.isVoiceReading) {
            this.startVoiceReading(this.currentChunkIndex || 0, 0);
            return;
        }

        this.isVoicePaused = false;
        this.updateVoicePlayerUIState(true);
        this.startSpeechKeepAlive();

        if (window.speechSynthesis && window.speechSynthesis.paused) {
            window.speechSynthesis.resume();
        } else {
            // Re-play from the current active word in the current chunk
            const currentChunk = this.voiceChunks[this.currentChunkIndex];
            const currentWordSpan = this.currentActiveWordSpan;
            const wordIdx = currentChunk && currentWordSpan ? Math.max(0, currentChunk.spans.indexOf(currentWordSpan)) : 0;
            this.playVoiceChunk(this.currentChunkIndex, wordIdx);
        }
    }

    toggleVoicePlayPause() {
        if (!this.isVoiceReading) {
            const firstWord = this.findFirstVisibleWord();
            if (firstWord) {
                this.startVoiceReadingFromWord(firstWord);
            } else {
                this.startVoiceReading(0, 0);
            }
        } else if (this.isVoicePaused) {
            this.resumeVoiceReading();
        } else {
            this.pauseVoiceReading();
        }
    }

    stopVoiceReading() {
        this.isVoiceReading = false;
        this.isVoicePaused = false;
        clearTimeout(this._nextChunkTimer);
        this.stopSpeechKeepAlive();
        this.stopCurrentVoiceAudio();
        this.clearVoiceHighlights();
        this.updateVoicePlayerUIState(false);

        if (this.dom.voiceStatusText) {
            this.dom.voiceStatusText.textContent = 'Ready to read';
        }
        if (this.dom.voiceTextPreview) {
            this.dom.voiceTextPreview.textContent = 'Click any word to read from there';
        }
    }

    stopCurrentVoiceAudio() {
        this.stopSpeechKeepAlive();
        clearTimeout(this._nextChunkTimer);

        if (window.speechSynthesis) {
            this._isCancelingForNewChunk = true;
            window.speechSynthesis.cancel();
            this._isCancelingForNewChunk = false;
        }
        if (this.currentVoiceAudio) {
            this.currentVoiceAudio.pause();
            this.currentVoiceAudio.src = '';
            this.currentVoiceAudio = null;
        }
    }

    prevVoiceSentence() {
        if (!this.voiceChunks.length) return;
        const target = Math.max(0, this.currentChunkIndex - 1);
        this.startVoiceReading(target, 0);
    }

    nextVoiceSentence() {
        if (!this.voiceChunks.length) return;
        const target = Math.min(this.voiceChunks.length - 1, this.currentChunkIndex + 1);
        this.startVoiceReading(target, 0);
    }

    setVoiceSpeed(speed) {
        const clamped = Math.max(0.5, Math.min(2.0, Math.round(speed * 100) / 100));
        this.voiceSpeed = clamped;
        localStorage.setItem('reading_voice_speed', this.voiceSpeed);

        this.updateVoiceSpeedUI();

        // If actively speaking, re-speak current sentence with the new speed immediately!
        if (this.isVoiceReading && !this.isVoicePaused) {
            const currentChunk = this.voiceChunks[this.currentChunkIndex];
            const currentWordSpan = this.currentActiveWordSpan;
            const wordIdx = currentChunk && currentWordSpan ? Math.max(0, currentChunk.spans.indexOf(currentWordSpan)) : 0;
            this.playVoiceChunk(this.currentChunkIndex, wordIdx);
        }

        this.showToast(`Voice Speed: ${this.voiceSpeed.toFixed(2)}x`);
    }

    updateVoiceSpeedUI() {
        const valStr = `${this.voiceSpeed.toFixed(1)}x`;

        // Update player slider and text
        if (this.dom.voiceSpeedSlider) this.dom.voiceSpeedSlider.value = this.voiceSpeed;
        if (this.dom.voiceSpeedVal) this.dom.voiceSpeedVal.textContent = valStr;

        // Update settings drawer slider and text
        if (this.dom.settingsVoiceSpeedSlider) this.dom.settingsVoiceSpeedSlider.value = this.voiceSpeed;
        if (this.dom.settingsVoiceSpeedVal) this.dom.settingsVoiceSpeedVal.textContent = valStr;

        // Update speed preset pills
        document.querySelectorAll('.voice-speed-pill').forEach(pill => {
            const spd = parseFloat(pill.dataset.speed);
            pill.classList.toggle('active', Math.abs(spd - this.voiceSpeed) < 0.04);
        });
    }

    updateVoicePlayerUIState(isPlaying) {
        if (this.dom.voiceStatusIndicator) {
            this.dom.voiceStatusIndicator.classList.toggle('playing', isPlaying);
            this.dom.voiceStatusIndicator.classList.toggle('paused', !isPlaying && this.isVoicePaused);
        }
        if (this.dom.voicePlayPauseBtn) {
            this.dom.voicePlayPauseBtn.textContent = isPlaying ? 'Pause' : 'Play';
            this.dom.voicePlayPauseBtn.title = isPlaying ? 'Pause (Space)' : 'Play (Space)';
        }
        if (this.dom.voiceStatusText) {
            this.dom.voiceStatusText.textContent = isPlaying ? 'Reading' : (this.isVoicePaused ? 'Paused' : 'Ready');
        }
    }

    clearVoiceHighlights() {
        if (this.currentActiveWordSpan) {
            this.currentActiveWordSpan.classList.remove('reading-current-word');
            this.currentActiveWordSpan = null;
        }
        if (!this.dom.bodyContent) return;
        this.dom.bodyContent.querySelectorAll('.reading-current-sentence').forEach(el => el.classList.remove('reading-current-sentence'));
        this.dom.bodyContent.querySelectorAll('.reading-current-word').forEach(el => el.classList.remove('reading-current-word'));
    }

    // =========================================================================
    // Vocabulary Management & Persistence
    // =========================================================================

    toggleSaveCurrentPopup() {
        if (!this.currentPopupData) return;
        const { text, translation, type, srcLang } = this.currentPopupData;
        const existingIdx = this.savedVocabulary.findIndex(item => item.text.toLowerCase() === text.toLowerCase());

        if (existingIdx !== -1) {
            // Remove
            this.savedVocabulary.splice(existingIdx, 1);
            this.showToast('Removed from Vocabulary');
        } else {
            // Add
            this.savedVocabulary.unshift({
                id: Date.now(),
                text: text,
                translation: translation,
                type: type,
                lang: srcLang,
                book: this.currentBook ? this.currentBook.title : 'General',
                date: new Date().toLocaleDateString()
            });
            this.showToast('Saved to Vocabulary');
        }

        this.saveVocabularyToStorage();
        this.updateSaveButtonState(text);
        this.renderVocabularyList();
    }

    updateSaveButtonState(text) {
        if (!this.dom.popupSaveBtn) return;
        const isSaved = this.savedVocabulary.some(item => item.text.toLowerCase() === text.toLowerCase());
        if (isSaved) {
            this.dom.popupSaveBtn.classList.add('saved');
            this.dom.popupSaveBtn.textContent = 'Saved';
        } else {
            this.dom.popupSaveBtn.classList.remove('saved');
            this.dom.popupSaveBtn.textContent = 'Save';
        }
    }

    loadSavedVocabulary() {
        try {
            const raw = localStorage.getItem('reading_user_vocabulary');
            this.savedVocabulary = raw ? JSON.parse(raw) : [];
        } catch (e) {
            this.savedVocabulary = [];
        }
    }

    saveVocabularyToStorage() {
        try {
            localStorage.setItem('reading_user_vocabulary', JSON.stringify(this.savedVocabulary));
        } catch (e) {
            console.warn('Could not save vocabulary:', e);
        }
        if (this.dom.vocabCountBadge) {
            this.dom.vocabCountBadge.textContent = this.savedVocabulary.length;
        }
    }

    renderVocabularyList(filterQuery = '') {
        if (!this.dom.vocabList) return;
        this.dom.vocabList.innerHTML = '';

        let items = this.savedVocabulary;
        if (filterQuery) {
            items = items.filter(i =>
                i.text.toLowerCase().includes(filterQuery) ||
                i.translation.toLowerCase().includes(filterQuery) ||
                i.book.toLowerCase().includes(filterQuery)
            );
        }

        if (this.dom.vocabCountBadge) {
            this.dom.vocabCountBadge.textContent = this.savedVocabulary.length;
        }

        if (items.length === 0) {
            this.dom.vocabList.innerHTML = `
                <div class="empty-state">
                    <p>No saved words yet.</p>
                    <p style="font-size: 0.78rem; margin-top: 0.4rem;">Tap any word or sentence in the book, then select "Save" to add it to your vocabulary list.</p>
                </div>
            `;
            return;
        }

        items.forEach(item => {
            const card = document.createElement('div');
            card.className = 'vocab-card';
            card.innerHTML = `
                <div class="vocab-card-top">
                    <span class="vocab-word">${item.text}</span>
                    <button class="popup-mini-btn vocab-speak-btn" title="Listen">Listen</button>
                </div>
                <div class="vocab-trans">${item.translation}</div>
                <div class="vocab-meta">
                    <span>${item.book} • ${item.date}</span>
                    <button class="popup-mini-btn vocab-del-btn" title="Remove">✕</button>
                </div>
            `;

            card.querySelector('.vocab-speak-btn')?.addEventListener('click', (e) => {
                e.stopPropagation();
                this.speakText(item.text, item.lang || 'de');
            });

            card.querySelector('.vocab-del-btn')?.addEventListener('click', (e) => {
                e.stopPropagation();
                this.savedVocabulary = this.savedVocabulary.filter(i => i.id !== item.id);
                this.saveVocabularyToStorage();
                this.renderVocabularyList(filterQuery);
            });

            this.dom.vocabList.appendChild(card);
        });
    }

    exportVocabularyCSV() {
        if (this.savedVocabulary.length === 0) {
            this.showToast('No vocabulary items to export');
            return;
        }
        let csv = 'Word / Phrase,English Translation,Type,Language,Book,Date\n';
        this.savedVocabulary.forEach(item => {
            const escape = (str) => `"${(str || '').replace(/"/g, '""')}"`;
            csv += `${escape(item.text)},${escape(item.translation)},${escape(item.type)},${escape(item.lang)},${escape(item.book)},${escape(item.date)}\n`;
        });

        this.downloadFile(csv, 'reading-vocabulary.csv', 'text/csv');
        this.showToast('Exported CSV for Anki & Flashcards!');
    }

    exportVocabularyJSON() {
        if (this.savedVocabulary.length === 0) {
            this.showToast('No vocabulary items to export');
            return;
        }
        const json = JSON.stringify(this.savedVocabulary, null, 2);
        this.downloadFile(json, 'reading-vocabulary.json', 'application/json');
        this.showToast('Exported JSON notebook!');
    }

    downloadFile(content, fileName, mimeType) {
        const blob = new Blob([content], { type: mimeType });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = fileName;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
    }

    // =========================================================================
    // Drawers, Modals & Settings
    // =========================================================================

    openDrawer(type) {
        this.closeAllDrawers();
        this.dom.overlay?.classList.add('open');

        if (type === 'toc') {
            this.dom.tocDrawer?.classList.add('open');
        } else if (type === 'settings') {
            this.dom.settingsDrawer?.classList.add('open');
        } else if (type === 'vocab') {
            this.renderVocabularyList();
            this.dom.vocabDrawer?.classList.add('open');
        } else if (type === 'bookmarks') {
            this.renderBookmarksDrawer();
            this.dom.bookmarksDrawer?.classList.add('open');
        }
    }

    closeAllDrawers() {
        this.dom.overlay?.classList.remove('open');
        this.dom.tocDrawer?.classList.remove('open');
        this.dom.settingsDrawer?.classList.remove('open');
        this.dom.vocabDrawer?.classList.remove('open');
        this.dom.bookmarksDrawer?.classList.remove('open');
        this.dom.libraryModal?.classList.remove('open');
        this.dom.pasteModal?.classList.remove('open');
        this.dom.webModal?.classList.remove('open');
        if (this.dom.authModal) {
            this.dom.authModal.classList.remove('open');
            this.dom.authModal.hidden = true;
        }
        if (this.dom.authUsernameInput) this.dom.authUsernameInput.disabled = true;
        if (this.dom.authPasswordInput) this.dom.authPasswordInput.disabled = true;
        if (this.dom.webSuggestions) this.dom.webSuggestions.style.display = 'none';
    }

    openWebModal() {
        this.closeAllDrawers();
        this.renderQuickTopics();
        this.dom.overlay?.classList.add('open');
        this.dom.webModal?.classList.add('open');
        setTimeout(() => this.dom.webSearchInput?.focus(), 120);
    }

    openPasteModal(defaultTitle = '') {
        this.closeAllDrawers();
        if (this.dom.pasteTitleInput && defaultTitle) {
            this.dom.pasteTitleInput.value = defaultTitle;
        }
        this.dom.overlay?.classList.add('open');
        this.dom.pasteModal?.classList.add('open');
    }

    openLibraryModal() {
        this.closeAllDrawers();
        this.renderBookshelf();
        this.dom.libraryModal?.classList.add('open');
    }

    renderBookshelf() {
        if (!this.dom.bookShelfGrid) return;
        this.dom.bookShelfGrid.innerHTML = '';

        let books = this.booksManifest.filter(b => b.language !== 'fr' && b.language !== 'es');
        if (this.activeLibraryFilter === 'beginner') {
            books = books.filter(b => b.difficultyLevel === 'beginner' || (b.difficulty && b.difficulty.includes('Beginner')));
        } else if (this.activeLibraryFilter === 'intermediate') {
            books = books.filter(b => b.difficultyLevel === 'intermediate' || (b.difficulty && b.difficulty.includes('Intermediate')));
        } else if (this.activeLibraryFilter === 'advanced') {
            books = books.filter(b => b.difficultyLevel === 'advanced' || (b.difficulty && b.difficulty.includes('Advanced')));
        } else if (this.activeLibraryFilter === 'cloud') {
            books = books.filter(b => b.isCloud || b.source === 'cloud' || b.source === 'custom');
        }

        if (books.length === 0) {
            this.dom.bookShelfGrid.innerHTML = `
                <div class="library-empty-state">
                    <div class="library-empty-title">No books in this category</div>
                    <div class="library-empty-sub">Use "Import File" or "Paste Text" above to add a book.</div>
                </div>
            `;
            return;
        }

        books.forEach(book => {
            const card = document.createElement('div');
            card.className = `book-card ${this.currentBook && this.currentBook.id === book.id ? 'active-book' : ''}`;

            const monogram = (book.title || 'B').trim().charAt(0).toUpperCase();
            const coverHtml = book.cover
                ? `<img src="${book.cover}" alt="${book.title}" class="book-cover-img" />`
                : `<div class="book-cover-monogram">${monogram}</div>`;

            const diffClass = (book.difficultyLevel === 'beginner' || (book.difficulty && book.difficulty.includes('Beginner')))
                ? 'diff-beginner'
                : (book.difficultyLevel === 'advanced' ? 'diff-advanced' : 'diff-intermediate');

            const isStaticAsset = [
                'grimms-maerchen', 'deutsche-fabeln', 'alltagsgeschichten',
                'japanische-maerchen', 'der-fremde', 'die-verwandlung'
            ].includes(book.id);
            const isDeletable = !isStaticAsset || book.isCloud || book.source === 'cloud' || book.source === 'custom';

            const delBtnHtml = isDeletable
                ? `<button class="book-card-del-btn" title="Remove book" type="button">Remove</button>`
                : '';

            const savedSpot = this.getBestSavedSpotForBook(book.id);
            const bookmarkBadgeHtml = savedSpot
                ? `<span class="book-card-bookmark-badge" title="Saved reading position">Ch. ${(savedSpot.chapterIndex || 0) + 1} · ${Math.round((savedSpot.scrollPercent || 0) * 100)}%</span>`
                : '';

            card.innerHTML = `
                <div class="book-cover-wrap">
                    ${coverHtml}
                </div>
                <div class="book-card-content">
                    <div class="book-card-top-row">
                        <span class="diff-badge ${diffClass}">${book.difficulty || 'Book'}</span>
                        ${book.isCloud ? `<span class="badge-tag">Uploaded</span>` : ''}
                        ${bookmarkBadgeHtml}
                    </div>
                    <div class="book-card-title">${book.title}</div>
                    <div class="book-card-author">${book.author || 'Unknown Author'}${book.year ? ` (${book.year})` : ''}</div>
                    <div class="book-card-desc">${book.description || ''}</div>
                    <div class="book-card-footer">
                        <span>${book.chaptersCount || 1} ${(book.chaptersCount || 1) === 1 ? 'chapter' : 'chapters'}</span>
                        ${delBtnHtml}
                    </div>
                </div>
            `;

            const delBtn = card.querySelector('.book-card-del-btn');
            if (delBtn) {
                delBtn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    this.deleteBook(book.id);
                });
            }

            card.addEventListener('click', () => {
                this.loadBook(book.id);
            });

            this.dom.bookShelfGrid.appendChild(card);
        });
    }

    // =========================================================================
    // Custom Book Upload & In-Browser EPUB Parser
    // =========================================================================

    async handleFileUpload(file) {
        try {
            this.showToast(`Processing: ${file.name}...`);
            let bookData = null;

            if (file.name.toLowerCase().endsWith('.epub')) {
                bookData = await this.parseEpubFile(file);
            } else if (file.name.toLowerCase().endsWith('.html') || file.name.toLowerCase().endsWith('.xhtml')) {
                const html = await file.text();
                const name = file.name.replace(/\.[^/.]+$/, '');
                bookData = {
                    id: `html-${Date.now()}`,
                    title: name,
                    author: 'Custom Upload',
                    language: 'de',
                    languageName: 'German',
                    targetLanguage: 'en',
                    description: 'Custom HTML Book',
                    difficulty: 'Uploaded File',
                    difficultyLevel: 'intermediate',
                    chaptersCount: 1,
                    isCloud: true,
                    source: 'cloud',
                    updatedAt: Date.now(),
                    chapters: [{
                        index: 0,
                        id: 'chap-1',
                        title: 'Chapter 1',
                        html: html
                    }]
                };
            } else {
                // Text file (.txt or generic)
                const text = await file.text();
                const name = file.name.replace(/\.[^/.]+$/, '');
                const paragraphs = text.split(/\n\s*\n/).filter(p => p.trim().length > 0);
                const bodyHtml = paragraphs.map(p => `<p>${p.replace(/\n/g, ' ')}</p>`).join('\n');
                bookData = {
                    id: `txt-${Date.now()}`,
                    title: name,
                    author: 'Custom Text',
                    language: 'de',
                    languageName: 'German',
                    targetLanguage: 'en',
                    description: `Text Document (${paragraphs.length} paragraphs)`,
                    difficulty: 'Uploaded Text',
                    difficultyLevel: 'intermediate',
                    chaptersCount: 1,
                    isCloud: true,
                    source: 'cloud',
                    updatedAt: Date.now(),
                    chapters: [{
                        index: 0,
                        id: 'chap-1',
                        title: 'Chapter 1',
                        html: bodyHtml
                    }]
                };
            }

            if (bookData) {
                this.currentBook = bookData;
                this.currentChapterIndex = 0;
                localStorage.setItem('reading_active_book_id', bookData.id);
                this.renderBookMeta();
                this.renderTOC();
                this.renderChapter(0);
                this.closeAllDrawers();
                this.showToast(`Opened: ${bookData.title}`);

                // Automatically save to local and Firebase Cloud Library
                await this.saveBookToCloudAndLocal(bookData);
            }
        } catch (err) {
            console.error('EPUB / File parsing error:', err);
            alert(`Could not parse EPUB book: ${err.message}`);
            this.showToast('Failed to open file. Please verify it is a valid EPUB/text file.');
        }
    }

    /**
     * Parses an EPUB (.epub) ZIP archive in-browser using JSZip.
     * Extracts OPF manifest, spine reading order, chapter XHTML documents,
     * inlines embedded images into base64 data URLs, and structures clean chapters.
     */
    async parseEpubFile(file) {
        if (!window.JSZip) {
            throw new Error('JSZip library not loaded. Please check your internet connection.');
        }

        const zip = await window.JSZip.loadAsync(file);

        // Helper to locate files in zip with case-insensitivity and slash normalization
        const findZipFile = (path) => {
            if (zip.file(path)) return zip.file(path);
            const normPath = path.replace(/\\/g, '/');
            if (zip.file(normPath)) return zip.file(normPath);
            const lower = normPath.toLowerCase();
            for (const name of Object.keys(zip.files)) {
                if (name.toLowerCase() === lower) return zip.files[name];
            }
            const baseName = normPath.split('/').pop().toLowerCase();
            for (const name of Object.keys(zip.files)) {
                if (name.split('/').pop().toLowerCase() === baseName) return zip.files[name];
            }
            return null;
        };

        const resolveZipPath = (baseDir, relativePath) => {
            const raw = (baseDir + decodeURIComponent(relativePath)).replace(/\\/g, '/');
            const parts = raw.split('/');
            const stack = [];
            for (const part of parts) {
                if (part === '.' || part === '') continue;
                if (part === '..') {
                    if (stack.length > 0) stack.pop();
                } else {
                    stack.push(part);
                }
            }
            return stack.join('/');
        };

        // 1. Read META-INF/container.xml to find the root OPF file
        let containerFile = findZipFile('META-INF/container.xml');
        let opfPath = null;
        const domParser = new DOMParser();

        if (containerFile) {
            const containerXml = await containerFile.async('string');
            const containerDoc = domParser.parseFromString(containerXml, 'application/xml');
            const rootfile = containerDoc.querySelector('rootfile');
            if (rootfile) {
                opfPath = rootfile.getAttribute('full-path');
            }
        }

        if (!opfPath) {
            // Fallback: search for any .opf file in the archive
            for (const name of Object.keys(zip.files)) {
                if (name.toLowerCase().endsWith('.opf')) {
                    opfPath = name;
                    break;
                }
            }
        }

        if (!opfPath) {
            throw new Error('No OPF package manifest found inside EPUB archive.');
        }

        const opfFile = findZipFile(opfPath);
        if (!opfFile) {
            throw new Error(`OPF package file not found at path: ${opfPath}`);
        }

        const opfDir = opfPath.includes('/') ? opfPath.substring(0, opfPath.lastIndexOf('/') + 1) : '';
        const opfXml = await opfFile.async('string');
        const opfDoc = domParser.parseFromString(opfXml, 'application/xml');

        // 2. Extract Metadata (Title, Author, Language)
        const titleEl = opfDoc.querySelector('title');
        const creatorEl = opfDoc.querySelector('creator');
        const langEl = opfDoc.querySelector('language');

        const fallbackName = file.name
            .replace(/\.[^/.]+$/, '')
            .replace(/\{[^}]+\}/g, ' ')
            .replace(/\[[^\]]+\]/g, ' ')
            .replace(/\s+/g, ' ')
            .trim();

        const bookTitle = titleEl?.textContent?.trim() || fallbackName || 'Untitled EPUB';
        const bookAuthor = creatorEl?.textContent?.trim() || 'Unknown Author';
        const rawLang = langEl?.textContent?.trim()?.toLowerCase() || 'de';
        const bookLang = rawLang.split('-')[0].split('_')[0].slice(0, 2) || 'de';

        const langMap = {
            'de': 'German',
            'en': 'English',
            'fr': 'French',
            'es': 'Spanish',
            'it': 'Italian',
            'ru': 'Russian',
            'ja': 'Japanese'
        };

        // 3. Map manifest items: id -> href & media-type
        const manifestMap = {};
        opfDoc.querySelectorAll('manifest > item').forEach(item => {
            const id = item.getAttribute('id');
            const href = item.getAttribute('href');
            const mediaType = item.getAttribute('media-type');
            if (id && href) {
                manifestMap[id] = { href, mediaType };
            }
        });

        // 4. Read spine itemrefs to preserve the exact linear reading order
        const spineRefs = Array.from(opfDoc.querySelectorAll('spine > itemref'));
        const chapters = [];

        for (let i = 0; i < spineRefs.length; i++) {
            const idref = spineRefs[i].getAttribute('idref');
            const item = manifestMap[idref];
            if (!item || !item.href) continue;

            const chapterZipPath = resolveZipPath(opfDir, item.href);
            const chapterFile = findZipFile(chapterZipPath);
            if (!chapterFile) continue;

            try {
                const chapterRaw = await chapterFile.async('string');
                const chapDoc = domParser.parseFromString(chapterRaw, 'text/html');

                const chapDir = chapterZipPath.includes('/') ? chapterZipPath.substring(0, chapterZipPath.lastIndexOf('/') + 1) : '';

                // Convert relative image URLs to base64 data URIs
                const imgEls = Array.from(chapDoc.querySelectorAll('img, image'));
                for (const img of imgEls) {
                    const src = img.getAttribute('src') || img.getAttribute('xlink:href') || img.getAttribute('href');
                    if (src && !src.startsWith('data:') && !src.startsWith('http://') && !src.startsWith('https://')) {
                        const imgPath = resolveZipPath(chapDir, src);
                        const imgFile = findZipFile(imgPath);
                        if (imgFile) {
                            try {
                                const ext = imgPath.split('.').pop().toLowerCase();
                                const mime = ext === 'png' ? 'image/png' : (ext === 'svg' ? 'image/svg+xml' : (ext === 'webp' ? 'image/webp' : 'image/jpeg'));
                                const b64 = await imgFile.async('base64');
                                const dataUri = `data:${mime};base64,${b64}`;
                                if (img.hasAttribute('src')) img.setAttribute('src', dataUri);
                                if (img.hasAttribute('xlink:href')) img.setAttribute('xlink:href', dataUri);
                                if (img.hasAttribute('href')) img.setAttribute('href', dataUri);
                            } catch (e) {
                                console.warn('Could not encode image:', imgPath, e);
                            }
                        }
                    }
                }

                // Extract Chapter Title
                const headingEl = chapDoc.querySelector('h1, h2, h3, .chapter-title, .title, title');
                let chapTitle = headingEl?.textContent?.trim()?.replace(/\s+/g, ' ');
                if (!chapTitle || chapTitle.length > 70) {
                    chapTitle = `Chapter ${chapters.length + 1}`;
                }

                // Remove script, style, and link elements to avoid polluting reader styles
                chapDoc.querySelectorAll('script, style, link').forEach(el => el.remove());

                const bodyHtml = chapDoc.body ? chapDoc.body.innerHTML.trim() : chapterRaw.trim();
                const textOnly = chapDoc.body ? chapDoc.body.textContent.trim() : '';

                // Skip only if completely empty (no text and no images)
                if (textOnly.length === 0 && !chapDoc.querySelector('img, image, svg')) {
                    continue;
                }

                chapters.push({
                    index: chapters.length,
                    id: `chap-${chapters.length + 1}`,
                    title: chapTitle,
                    html: bodyHtml
                });
            } catch (err) {
                console.warn(`Error parsing chapter ${item.href}:`, err);
            }
        }

        if (chapters.length === 0) {
            throw new Error('Could not extract any readable chapters from the EPUB.');
        }

        const detectedLang = this.detectBookLanguage(chapters, rawLang);
        const safeId = 'epub-' + Date.now() + '-' + Math.random().toString(36).substring(2, 6);
        return {
            id: safeId,
            title: bookTitle,
            author: bookAuthor,
            language: detectedLang.code,
            languageName: detectedLang.name,
            targetLanguage: 'en',
            description: `EPUB Book • ${chapters.length} chapters`,
            difficulty: 'Custom EPUB',
            difficultyLevel: 'intermediate',
            chaptersCount: chapters.length,
            isCloud: true,
            source: 'cloud',
            updatedAt: Date.now(),
            chapters: chapters
        };
    }

    /**
     * Persists uploaded/custom books to:
     * 1) localStorage (for fast offline reading on this machine)
     * 2) Firebase Realtime Database (so the book is automatically synchronized to other computers)
     */
    async saveBookToCloudAndLocal(bookData) {
        // 1. Save locally
        try {
            const localCustom = JSON.parse(localStorage.getItem('reading_custom_books') || '{}');
            localCustom[bookData.id] = bookData;
            localStorage.setItem('reading_custom_books', JSON.stringify(localCustom));
        } catch (e) {
            console.warn('LocalStorage save warning:', e);
        }

        const meta = {
            id: bookData.id,
            title: bookData.title,
            author: bookData.author || 'Custom Author',
            language: bookData.language || 'de',
            languageName: bookData.languageName || 'German',
            description: bookData.description || `Custom Book • ${bookData.chapters ? bookData.chapters.length : 1} Chapters`,
            difficulty: bookData.difficulty || 'Custom Book',
            difficultyLevel: bookData.difficultyLevel || 'intermediate',
            chaptersCount: bookData.chapters ? bookData.chapters.length : 1,
            isCloud: true,
            source: 'cloud',
            updatedAt: bookData.updatedAt || Date.now()
        };

        const existingIdx = this.booksManifest.findIndex(b => b.id === bookData.id);
        if (existingIdx >= 0) {
            this.booksManifest[existingIdx] = meta;
        } else {
            this.booksManifest.unshift(meta);
        }

        // 2. Sync to Firebase Cloud Database
        if (db) {
            try {
                this.showToast('Syncing book to Cloud Library...');
                await set(ref(db, `reading_books_meta/${bookData.id}`), meta);
                await set(ref(db, `reading_books/${bookData.id}`), bookData);
                this.showToast('Saved to Cloud Library.');
            } catch (err) {
                console.error('Firebase cloud save error:', err);
                this.showToast('Saved locally.');
            }
        }

        // Re-render shelf if open
        if (this.dom.libraryModal?.classList.contains('open')) {
            this.renderBookshelf();
        }
    }

    async deleteBook(bookId) {
        const book = this.booksManifest.find(b => b.id === bookId);
        const title = book ? book.title : 'this book';
        if (!confirm(`Are you sure you want to delete "${title}" from your library and cloud?`)) {
            return;
        }

        this.showToast(`Deleting "${title}"...`);

        // 1. Remove from in-memory manifest
        this.booksManifest = this.booksManifest.filter(b => b.id !== bookId);

        // 2. Remove from LocalStorage
        try {
            const localCustom = JSON.parse(localStorage.getItem('reading_custom_books') || '{}');
            if (localCustom[bookId]) {
                delete localCustom[bookId];
                localStorage.setItem('reading_custom_books', JSON.stringify(localCustom));
            }
        } catch (e) {
            console.warn('LocalStorage delete warning:', e);
        }

        // 3. Remove from Firebase Realtime Database
        if (db) {
            try {
                await remove(ref(db, `reading_books_meta/${bookId}`));
                await remove(ref(db, `reading_books/${bookId}`));
            } catch (err) {
                console.error('Firebase cloud delete error:', err);
            }
        }

        // 4. If currently reading this book, switch back to default
        if (this.currentBook && this.currentBook.id === bookId) {
            const fallbackId = this.booksManifest[0]?.id || 'japanische-maerchen';
            await this.loadBook(fallbackId);
        }

        // 5. Update UI
        this.renderBookshelf();
        this.showToast(`Deleted "${title}"`);
    }

    async createCustomBook(title, content, isHtml = false) {
        const paragraphs = content.split(/\n\s*\n/).filter(p => p.trim().length > 0);
        const bodyHtml = isHtml ? content : paragraphs.map(p => `<p>${p.replace(/\n/g, ' ')}</p>`).join('\n');

        const customBook = {
            id: `custom-${Date.now()}`,
            title: title || 'Custom Story',
            author: 'Custom Text',
            language: 'de',
            languageName: 'German',
            targetLanguage: 'en',
            description: `Custom text (${paragraphs.length} paragraphs)`,
            difficulty: 'Custom Text',
            difficultyLevel: 'intermediate',
            chaptersCount: 1,
            isCloud: true,
            source: 'cloud',
            updatedAt: Date.now(),
            chapters: [
                {
                    index: 0,
                    id: 'custom-chap-1',
                    title: 'Chapter 1',
                    html: bodyHtml
                }
            ]
        };

        this.currentBook = customBook;
        this.currentChapterIndex = 0;
        localStorage.setItem('reading_active_book_id', customBook.id);
        this.renderBookMeta();
        this.renderTOC();
        this.renderChapter(0);
        this.closeAllDrawers();
        this.showToast(`Loaded: ${customBook.title}`);

        await this.saveBookToCloudAndLocal(customBook);
    }

    async loadGutenbergFromUrl(url) {
        if (!url) return;
        this.showToast('Checking Gutenberg book...');

        // Clear previous hint
        if (this.dom.gutenbergHint) {
            this.dom.gutenbergHint.style.display = 'none';
            this.dom.gutenbergHint.innerHTML = '';
        }

        // Extract Gutenberg ID
        const idMatch = url.match(/\/(\d+)(?:\.[^/]+)?$/) || url.match(/ebooks\/(\d+)/) || url.match(/^(\d+)$/);
        if (!idMatch) {
            alert('Please enter a valid Project Gutenberg URL or eBook ID (e.g. 36227 or 23393)');
            return;
        }
        const ebookId = idMatch[1];

        // 1. Check if this book is already in our manifest or preloaded!
        const existing = this.booksManifest.find(b =>
            b.gutenbergId == ebookId ||
            b.id == ebookId ||
            (ebookId === '36227' && b.id === 'der-fremde') ||
            (ebookId === '23393' && b.id === 'japanische-maerchen') ||
            (ebookId === '22367' && b.id === 'die-verwandlung')
        );

        if (existing) {
            this.showToast(`Found "${existing.title}" in library! Loading...`);
            await this.loadBook(existing.id);
            return;
        }

        // 2. Check if local JSON exists for this ID
        try {
            const localRes = await fetch(`assets/books/${ebookId}.json`);
            if (localRes.ok) {
                const data = await localRes.json();
                this.currentBook = data;
                this.currentChapterIndex = 0;
                this.renderBookMeta();
                this.renderTOC();
                this.renderChapter(0);
                this.closeAllDrawers();
                this.showToast(`Loaded ${data.title}!`);
                return;
            }
        } catch (e) {}

        this.showToast(`Fetching Gutenberg #${ebookId}...`);

        // 3. Attempt downloading via CORS-friendly proxies with timeout
        const directUrl = `https://www.gutenberg.org/cache/epub/${ebookId}/pg${ebookId}.txt`;
        const proxyUrls = [
            `https://api.codetabs.com/v1/proxy?quest=${encodeURIComponent(directUrl)}`,
            `https://api.allorigins.win/raw?url=${encodeURIComponent(directUrl)}`
        ];

        let text = null;
        for (const pUrl of proxyUrls) {
            try {
                const controller = new AbortController();
                const timeoutId = setTimeout(() => controller.abort(), 6000);
                const res = await fetch(pUrl, { signal: controller.signal });
                clearTimeout(timeoutId);
                if (res.ok) {
                    const candidateText = await res.text();
                    if (candidateText && candidateText.length > 200 && !candidateText.includes('error code: 522')) {
                        text = candidateText;
                        break;
                    }
                }
            } catch (err) {
                // try next proxy
            }
        }

        if (text) {
            this.createCustomBook(`Gutenberg #${ebookId}`, text);
            this.showToast(`Loaded Gutenberg #${ebookId}!`);
            return;
        }

        // 4. If all automated downloads are blocked by Gutenberg's strict CORS/bot filter,
        // provide immediate, clear, friendly 1-click fallback buttons:
        if (this.dom.gutenbergHint) {
            this.dom.gutenbergHint.style.display = 'block';
            this.dom.gutenbergHint.innerHTML = `
                <div class="gutenberg-fallback-box">
                    <div class="gutenberg-fallback-title">
                        Project Gutenberg blocks direct browser downloads due to CORS policy.
                    </div>
                    <div class="gutenberg-fallback-sub">
                        To read <strong>Gutenberg #${ebookId}</strong>, open the text file or paste it directly:
                    </div>
                    <div class="gutenberg-fallback-actions">
                        <a href="${directUrl}" target="_blank" rel="noopener noreferrer" class="reader-icon-btn compact">
                            Open pg${ebookId}.txt ↗
                        </a>
                        <button type="button" class="reader-icon-btn compact primary" id="gutenberg-paste-helper-btn">
                            Paste Text
                        </button>
                    </div>
                </div>
            `;
            document.getElementById('gutenberg-paste-helper-btn')?.addEventListener('click', () => {
                this.openPasteModal(`Gutenberg #${ebookId}`);
            });
        }
        this.showToast('Gutenberg blocked direct browser download. See options below.');
    }

    // =========================================================================
    // Web & Wikipedia In-App Article Browser
    // =========================================================================

    handleWebSearchInput(query) {
        clearTimeout(this._searchTimer);
        const trimmed = (query || '').trim();
        if (trimmed.length < 2) {
            if (this.dom.webSuggestions) this.dom.webSuggestions.style.display = 'none';
            return;
        }

        this._searchTimer = setTimeout(async () => {
            const lang = this.dom.webLangSelect ? this.dom.webLangSelect.value : 'de';
            try {
                const searchUrl = `https://${lang}.wikipedia.org/w/api.php?action=opensearch&search=${encodeURIComponent(trimmed)}&limit=6&format=json&origin=*`;
                const res = await fetch(searchUrl);
                if (res.ok) {
                    const data = await res.json();
                    const suggestions = data[1] || [];
                    this.renderWebSuggestions(suggestions, lang);
                }
            } catch (e) {
                console.warn('Wikipedia OpenSearch error:', e);
            }
        }, 200);
    }

    renderWebSuggestions(suggestions, lang) {
        if (!this.dom.webSuggestions) return;
        if (!suggestions || suggestions.length === 0) {
            this.dom.webSuggestions.style.display = 'none';
            return;
        }

        this.dom.webSuggestions.innerHTML = '';
        suggestions.forEach(title => {
            const div = document.createElement('div');
            div.className = 'web-suggestion-item';
            div.innerHTML = `
                <span class="web-suggestion-title">${title}</span>
                <span class="web-suggestion-meta">${lang.toUpperCase()} Wikipedia</span>
            `;
            div.addEventListener('click', () => {
                if (this.dom.webSearchInput) this.dom.webSearchInput.value = title;
                this.dom.webSuggestions.style.display = 'none';
                this.loadWikipediaArticle(title, lang);
            });
            this.dom.webSuggestions.appendChild(div);
        });
        this.dom.webSuggestions.style.display = 'block';
    }

    triggerWebSearch() {
        const query = this.dom.webSearchInput ? this.dom.webSearchInput.value.trim() : '';
        if (!query) return;
        const lang = this.dom.webLangSelect ? this.dom.webLangSelect.value : 'de';
        if (this.dom.webSuggestions) this.dom.webSuggestions.style.display = 'none';
        this.loadWikipediaArticle(query, lang);
    }

    renderQuickTopics() {
        if (!this.dom.webQuickTopics) return;
        const lang = this.dom.webLangSelect ? this.dom.webLangSelect.value : 'de';

        const topicsByLang = {
            'de': [
                'Albert Camus', 'Philosophie', 'Künstliche Intelligenz', 'Franz Kafka',
                'Berlin', 'Deutsche Literatur', 'Grimms Märchen', 'Psychologie', 'Quantenmechanik', 'Sonne'
            ],
            'en': [
                'Albert Camus', 'Philosophy', 'Artificial intelligence', 'German literature', 'Existentialism'
            ]
        };

        const topics = topicsByLang[lang] || topicsByLang['de'];
        this.dom.webQuickTopics.innerHTML = '';

        topics.forEach(t => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'web-topic-chip';
            btn.textContent = t;
            btn.addEventListener('click', () => {
                if (this.dom.webSearchInput) this.dom.webSearchInput.value = t;
                this.loadWikipediaArticle(t, lang);
            });
            this.dom.webQuickTopics.appendChild(btn);
        });
    }

    /**
     * Loads any Wikipedia article in the chosen language.
     * Parses sections into chapters, fixes relative images, and enables live in-app reading.
     */
    async loadWikipediaArticle(query, lang = 'de', addToHistory = true) {
        if (!query || !query.trim()) return;
        let cleanQuery = query.trim();

        // Detect if input was a full Wikipedia URL (e.g. https://de.wikipedia.org/wiki/Albert_Camus)
        const urlMatch = cleanQuery.match(/([a-z]{2,3})\.wikipedia\.org\/wiki\/([^#?]+)/i);
        if (urlMatch) {
            lang = urlMatch[1].toLowerCase();
            cleanQuery = decodeURIComponent(urlMatch[2]).replace(/_/g, ' ');
        }

        this.showToast(`Fetching "${cleanQuery}" from Wikipedia (${lang.toUpperCase()})...`);

        try {
            const apiTitle = encodeURIComponent(cleanQuery.replace(/ /g, '_'));
            let articleHtml = null;
            let articleTitle = cleanQuery;

            // 1. Attempt direct REST API HTML fetch
            const restUrl = `https://${lang}.wikipedia.org/api/rest_v1/page/html/${apiTitle}`;
            const res = await fetch(restUrl);
            if (res.ok) {
                articleHtml = await res.text();
            } else {
                // Fallback: search via OpenSearch for closest match
                const searchUrl = `https://${lang}.wikipedia.org/w/api.php?action=opensearch&search=${encodeURIComponent(cleanQuery)}&limit=1&format=json&origin=*`;
                const sRes = await fetch(searchUrl);
                if (sRes.ok) {
                    const sData = await sRes.json();
                    if (sData[1] && sData[1][0]) {
                        articleTitle = sData[1][0];
                        const retryUrl = `https://${lang}.wikipedia.org/api/rest_v1/page/html/${encodeURIComponent(articleTitle.replace(/ /g, '_'))}`;
                        const rRes = await fetch(retryUrl);
                        if (rRes.ok) {
                            articleHtml = await rRes.text();
                        }
                    }
                }
            }

            if (!articleHtml) {
                throw new Error(`Could not find Wikipedia article for "${cleanQuery}".`);
            }

            // 2. Parse and sanitize article HTML
            const domParser = new DOMParser();
            const doc = domParser.parseFromString(articleHtml, 'text/html');

            const titleEl = doc.querySelector('title, h1');
            if (titleEl) {
                articleTitle = titleEl.textContent.trim().replace(/ - Wikipedia.*$/, '');
            }

            // Remove unneeded Wikipedia UI junk
            doc.querySelectorAll('script, style, link, .mw-editsection, .navbox, .vertical-navbox, .metadata, sup.reference').forEach(el => el.remove());

            // Fix image src protocols (e.g. //upload.wikimedia.org -> https://upload.wikimedia.org)
            doc.querySelectorAll('img, source').forEach(img => {
                const src = img.getAttribute('src');
                if (src && src.startsWith('//')) {
                    img.setAttribute('src', 'https:' + src);
                }
                const srcset = img.getAttribute('srcset');
                if (srcset) {
                    img.setAttribute('srcset', srcset.replace(/(^|\s)\/\//g, '$1https://'));
                }
            });

            // 3. Structure into chapters by major section
            const sections = Array.from(doc.querySelectorAll('section'));
            const chapters = [];

            if (sections.length > 1) {
                sections.forEach((sec, idx) => {
                    const h = sec.querySelector('h2, h3, h1');
                    let secTitle = h ? h.textContent.trim() : (idx === 0 ? 'Introduction' : `Section ${idx + 1}`);
                    const secText = sec.textContent.trim();
                    if (secText.length > 25 || sec.querySelector('img')) {
                        chapters.push({
                            index: chapters.length,
                            id: `sec-${chapters.length + 1}`,
                            title: secTitle,
                            html: sec.innerHTML
                        });
                    }
                });
            }

            if (chapters.length === 0) {
                chapters.push({
                    index: 0,
                    id: 'sec-1',
                    title: articleTitle,
                    html: doc.body ? doc.body.innerHTML : articleHtml
                });
            }

            const langNameMap = {
                'de': 'German',
                'en': 'English'
            };

            const bookData = {
                id: `wiki-${lang}-${encodeURIComponent(articleTitle).toLowerCase().replace(/%/g, '').substring(0, 30)}`,
                title: articleTitle,
                author: `Wikipedia (${lang.toUpperCase()})`,
                language: lang,
                languageName: langNameMap[lang] || lang.toUpperCase(),
                targetLanguage: 'en',
                description: `Wikipedia Article • ${chapters.length} sections`,
                difficulty: 'Wikipedia Article',
                difficultyLevel: 'intermediate',
                chaptersCount: chapters.length,
                isWebArticle: true,
                webUrl: `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(articleTitle.replace(/ /g, '_'))}`,
                isCloud: false,
                source: 'web',
                updatedAt: Date.now(),
                chapters: chapters
            };

            // 4. Update Web History
            if (addToHistory) {
                this.webHistory = this.webHistory.slice(0, this.webHistoryIndex + 1);
                this.webHistory.push({ title: articleTitle, lang: lang });
                this.webHistoryIndex = this.webHistory.length - 1;
            }
            this.updateWebNavHistoryButtons();

            // 5. Render Book & Close Modal
            this.currentBook = bookData;
            this.currentChapterIndex = 0;
            // Note: Wikipedia articles are ephemeral live reading sessions and not saved to the library
            this.renderBookMeta();
            this.renderTOC();
            this.renderChapter(0);
            this.closeAllDrawers();
            this.showToast(`Opened: ${articleTitle}`);

        } catch (err) {
            console.error('Wikipedia load error:', err);
            alert(`Could not load Wikipedia article: ${err.message}`);
            this.showToast('Failed to load Wikipedia article.');
        }
    }

    navigateWebHistory(delta) {
        const newIndex = this.webHistoryIndex + delta;
        if (newIndex >= 0 && newIndex < this.webHistory.length) {
            this.webHistoryIndex = newIndex;
            const item = this.webHistory[newIndex];
            this.loadWikipediaArticle(item.title, item.lang, false);
            this.updateWebNavHistoryButtons();
        }
    }

    updateWebNavHistoryButtons() {
        if (this.dom.webNavBackBtn) {
            this.dom.webNavBackBtn.disabled = this.webHistoryIndex <= 0;
        }
        if (this.dom.webNavForwardBtn) {
            this.dom.webNavForwardBtn.disabled = this.webHistoryIndex >= this.webHistory.length - 1;
        }
    }

    // =========================================================================
    // Reader Settings & Themes
    // =========================================================================

    loadSettings() {
        try {
            const saved = localStorage.getItem('reading_app_settings');
            if (saved) {
                this.settings = Object.assign(this.settings, JSON.parse(saved));
            }
        } catch (e) {
            // Default settings
        }
    }

    saveSettings() {
        localStorage.setItem('reading_app_settings', JSON.stringify(this.settings));
    }

    applySettings() {
        this.setTheme(this.settings.theme);
        this.setFontFamily(this.settings.fontFamily);
        this.setFontSize(this.settings.fontSize);
        this.setLineHeight(this.settings.lineHeight);
        this.setMaxWidth(this.settings.maxWidth);

        // Update slider values in settings drawer
        const sizeSlider = document.getElementById('settings-font-size-slider');
        if (sizeSlider) sizeSlider.value = this.settings.fontSize;
        const sizeVal = document.getElementById('font-size-val');
        if (sizeVal) sizeVal.textContent = `${this.settings.fontSize}px`;

        const lhSlider = document.getElementById('settings-line-height-slider');
        if (lhSlider) lhSlider.value = this.settings.lineHeight;
        const lhVal = document.getElementById('line-height-val');
        if (lhVal) lhVal.textContent = this.settings.lineHeight.toFixed(1);

        const wSlider = document.getElementById('settings-width-slider');
        if (wSlider) wSlider.value = this.settings.maxWidth;
        const wVal = document.getElementById('width-val');
        if (wVal) wVal.textContent = `${this.settings.maxWidth}px`;

        if (this.dom.targetLangSelect) {
            this.dom.targetLangSelect.value = this.settings.targetLanguage || 'en';
        }

        this.updateVoiceSpeedUI();
    }

    setBookLanguage(langCode) {
        if (!this.currentBook || !langCode) return;
        const langMap = {
            'en': 'English',
            'de': 'German',
            'fr': 'French',
            'es': 'Spanish',
            'it': 'Italian',
            'ru': 'Russian',
            'nl': 'Dutch',
            'ja': 'Japanese'
        };
        const code = langCode.toLowerCase();
        const name = langMap[code] || code.toUpperCase();
        const bookId = this.currentBook.id;

        this.currentBook.language = code;
        this.currentBook.languageName = name;
        this.currentBook.languageManual = true;

        try {
            const overrides = JSON.parse(localStorage.getItem('reading_book_lang_overrides') || '{}');
            overrides[bookId] = { code, name };
            localStorage.setItem('reading_book_lang_overrides', JSON.stringify(overrides));

            const localCustom = JSON.parse(localStorage.getItem('reading_custom_books') || '{}');
            if (localCustom[bookId]) {
                localCustom[bookId].language = code;
                localCustom[bookId].languageName = name;
                localCustom[bookId].languageManual = true;
                localStorage.setItem('reading_custom_books', JSON.stringify(localCustom));
            }
            const manifestEntry = this.booksManifest.find(b => b.id === bookId);
            if (manifestEntry) {
                manifestEntry.language = code;
                manifestEntry.languageName = name;
            }
            if (db && (this.currentBook.isCloud || this.currentBook.source === 'cloud')) {
                set(ref(db, `reading_books/${bookId}/language`), code).catch(() => {});
                set(ref(db, `reading_books/${bookId}/languageName`), name).catch(() => {});
                set(ref(db, `reading_books/${bookId}/languageManual`), true).catch(() => {});
                set(ref(db, `reading_books_meta/${bookId}/language`), code).catch(() => {});
                set(ref(db, `reading_books_meta/${bookId}/languageName`), name).catch(() => {});
            }
        } catch (e) {}

        this.renderBookMeta();
        this.updateVoiceLanguageBadge();

        // If voice reading is currently active, immediately restart the current chunk with the new voice
        if (this.isVoiceReading && !this.isVoicePaused) {
            this.playVoiceChunk(this.currentChunkIndex, 0);
        }

        this.showToast(`Book & voice language: ${name} (${code.toUpperCase()})`);
    }

    setTargetLanguage(langCode) {
        this.settings.targetLanguage = langCode || 'en';
        this.saveSettings();
        if (this.dom.targetLangSelect) {
            this.dom.targetLangSelect.value = this.settings.targetLanguage;
        }
        this.renderBookMeta();
        const label = this.dom.targetLangSelect?.selectedOptions?.[0]?.textContent || this.settings.targetLanguage.toUpperCase();
        this.showToast(`Translation language: ${label}`);
    }

    setTheme(themeName) {
        if (!this.dom.app) return;
        this.dom.app.classList.remove('theme-light', 'theme-sepia', 'theme-midnight', 'theme-dark', 'theme-forest');
        this.dom.app.classList.add(themeName);
        this.settings.theme = themeName;
        this.saveSettings();

        document.querySelectorAll('.theme-opt-btn').forEach(btn => {
            btn.classList.toggle('active', btn.dataset.theme === themeName);
        });
    }

    setFontFamily(fontClass) {
        if (!this.dom.contentWrap) return;
        this.dom.contentWrap.classList.remove('font-serif', 'font-classic', 'font-sans', 'font-literary');
        this.dom.contentWrap.classList.add(fontClass);
        this.settings.fontFamily = fontClass;
        this.saveSettings();

        document.querySelectorAll('.font-opt-btn').forEach(btn => {
            btn.classList.toggle('active', btn.dataset.font === fontClass);
        });
    }

    setFontSize(sizePx) {
        this.settings.fontSize = sizePx;
        document.documentElement.style.setProperty('--reader-font-size', `${sizePx}px`);
        this.saveSettings();
    }

    setLineHeight(lh) {
        this.settings.lineHeight = lh;
        document.documentElement.style.setProperty('--reader-line-height', lh);
        this.saveSettings();
    }

    setMaxWidth(maxW) {
        this.settings.maxWidth = maxW;
        document.documentElement.style.setProperty('--reader-max-width', `${maxW}px`);
        this.saveSettings();
    }

    // =========================================================================
    // User Authentication & Cloud-Synced Reading Bookmarks
    // =========================================================================

    escapeHtml(str) {
        return String(str || '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    sanitizeFirebaseKey(raw) {
        return String(raw || '').replace(/[.#$\[\]\/]/g, '_');
    }

    normalizeUsernameKey(username) {
        return String(username || '').trim().toLowerCase();
    }

    generateSalt() {
        const bytes = new Uint8Array(16);
        if (window.crypto && window.crypto.getRandomValues) {
            window.crypto.getRandomValues(bytes);
        } else {
            for (let i = 0; i < bytes.length; i++) {
                bytes[i] = Math.floor(Math.random() * 256);
            }
        }
        return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
    }

    async hashPassword(password, salt) {
        const input = `${salt}:${password}`;
        if (window.crypto && window.crypto.subtle) {
            const data = new TextEncoder().encode(input);
            const hashBuf = await window.crypto.subtle.digest('SHA-256', data);
            return Array.from(new Uint8Array(hashBuf), b => b.toString(16).padStart(2, '0')).join('');
        }
        let h1 = 0xdeadbeef ^ input.length;
        let h2 = 0x41c6ce57 ^ input.length;
        for (let i = 0; i < input.length; i++) {
            const ch = input.charCodeAt(i);
            h1 = Math.imul(h1 ^ ch, 2654435761);
            h2 = Math.imul(h2 ^ ch, 1597334677);
        }
        h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
        h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
        return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16);
    }

    getLocalUsersMap() {
        try {
            return JSON.parse(localStorage.getItem('reading_local_users') || '{}');
        } catch (e) {
            return {};
        }
    }

    saveLocalUsersMap(map) {
        try {
            localStorage.setItem('reading_local_users', JSON.stringify(map));
        } catch (e) {}
    }

    async restoreAuthSession() {
        try {
            const raw = localStorage.getItem('reading_auth_session');
            if (!raw) {
                this.updateAuthUI();
                return;
            }
            const session = JSON.parse(raw);
            if (!session || !session.key || !session.username) {
                this.updateAuthUI();
                return;
            }
            this.currentUser = { key: session.key, username: session.username };
            this.loadUserBookmarksFromLocal();
            this.updateAuthUI();
            await this.syncUserFromCloud();
        } catch (e) {
            console.warn('Could not restore auth session:', e);
            this.updateAuthUI();
        }
    }

    openAuthModal(mode = 'login') {
        this.closeAllDrawers();
        this.setAuthError('');

        if (this.currentUser) {
            if (this.dom.authFormView) this.dom.authFormView.style.display = 'none';
            if (this.dom.authAccountView) this.dom.authAccountView.style.display = 'block';
            if (this.dom.authModalHeading) this.dom.authModalHeading.textContent = 'Account';
            if (this.dom.authModalSubtext) this.dom.authModalSubtext.textContent = 'Your reading bookmarks sync automatically across devices.';
            if (this.dom.authProfileAvatar) {
                this.dom.authProfileAvatar.textContent = (this.currentUser.username || 'R').trim().charAt(0).toUpperCase();
            }
            if (this.dom.authProfileUsername) this.dom.authProfileUsername.textContent = this.currentUser.username;
            if (this.dom.authProfileStats) {
                const count = this.userBookmarks.length;
                this.dom.authProfileStats.textContent = `${count} bookmark${count === 1 ? '' : 's'} saved`;
            }
        } else {
            if (this.dom.authFormView) this.dom.authFormView.style.display = 'block';
            if (this.dom.authAccountView) this.dom.authAccountView.style.display = 'none';
            if (this.dom.authModalHeading) this.dom.authModalHeading.textContent = 'Account';
            if (this.dom.authModalSubtext) this.dom.authModalSubtext.textContent = 'Log in to bookmark where you stopped reading and sync across devices.';
            if (this.dom.authUsernameInput) this.dom.authUsernameInput.disabled = false;
            if (this.dom.authPasswordInput) this.dom.authPasswordInput.disabled = false;
            this.setAuthMode(mode);
            setTimeout(() => this.dom.authUsernameInput?.focus(), 100);
        }

        this.dom.overlay?.classList.add('open');
        if (this.dom.authModal) {
            this.dom.authModal.hidden = false;
            requestAnimationFrame(() => {
                this.dom.authModal?.classList.add('open');
            });
        }
    }

    setAuthMode(mode) {
        this.authMode = mode === 'signup' ? 'signup' : 'login';
        this.setAuthError('');
        this.dom.authTabLogin?.classList.toggle('active', this.authMode === 'login');
        this.dom.authTabSignup?.classList.toggle('active', this.authMode === 'signup');
        if (this.dom.authSubmitLabel) {
            this.dom.authSubmitLabel.textContent = this.authMode === 'signup' ? 'Create Account' : 'Log In';
        }
        if (this.dom.authPasswordInput) {
            this.dom.authPasswordInput.autocomplete = this.authMode === 'signup' ? 'new-password' : 'current-password';
        }
    }

    setAuthError(message) {
        if (!this.dom.authErrorMsg) return;
        if (message) {
            this.dom.authErrorMsg.textContent = message;
            this.dom.authErrorMsg.style.display = 'block';
        } else {
            this.dom.authErrorMsg.textContent = '';
            this.dom.authErrorMsg.style.display = 'none';
        }
    }

    async handleAuthSubmit() {
        const rawUsername = this.dom.authUsernameInput?.value.trim() || '';
        const password = this.dom.authPasswordInput?.value || '';

        if (!/^[a-zA-Z0-9_-]{3,24}$/.test(rawUsername)) {
            this.setAuthError('Username must be 3–24 characters using letters, numbers, underscores, or hyphens.');
            return;
        }
        if (password.length < 4) {
            this.setAuthError('Password must be at least 4 characters long.');
            return;
        }

        const userKey = this.normalizeUsernameKey(rawUsername);
        this.setAuthError('');
        if (this.dom.authSubmitBtn) this.dom.authSubmitBtn.disabled = true;

        try {
            let existingUser = null;
            let cloudAvailable = false;

            if (db) {
                try {
                    const snap = await get(ref(db, `reading_users/${userKey}`));
                    cloudAvailable = true;
                    if (snap.exists()) {
                        existingUser = snap.val();
                    }
                } catch (err) {
                    console.warn('Firebase auth lookup fallback to local:', err);
                }
            }

            if (!existingUser) {
                const localUsers = this.getLocalUsersMap();
                if (localUsers[userKey]) {
                    existingUser = localUsers[userKey];
                }
            }

            if (this.authMode === 'signup') {
                if (existingUser) {
                    this.setAuthError('That username is already taken. Switch to Log In or choose another username.');
                    return;
                }

                const salt = this.generateSalt();
                const passwordHash = await this.hashPassword(password, salt);
                const newUserRecord = {
                    username: rawUsername,
                    salt,
                    passwordHash,
                    createdAt: Date.now()
                };

                const localUsers = this.getLocalUsersMap();
                localUsers[userKey] = newUserRecord;
                this.saveLocalUsersMap(localUsers);

                if (db && cloudAvailable) {
                    try {
                        await set(ref(db, `reading_users/${userKey}`), newUserRecord);
                    } catch (err) {
                        console.warn('Firebase user create warning:', err);
                    }
                }

                await this.completeLogin({ key: userKey, username: rawUsername }, true);
            } else {
                if (!existingUser) {
                    this.setAuthError('No account found with that username. Switch to Create Account to sign up.');
                    return;
                }

                const candidateHash = await this.hashPassword(password, existingUser.salt || '');
                if (candidateHash !== existingUser.passwordHash) {
                    this.setAuthError('Incorrect password. Please try again.');
                    return;
                }

                await this.completeLogin({ key: userKey, username: existingUser.username || rawUsername }, false);
            }
        } catch (err) {
            console.error('Auth error:', err);
            this.setAuthError('Could not complete sign in. Please try again.');
        } finally {
            if (this.dom.authSubmitBtn) this.dom.authSubmitBtn.disabled = false;
        }
    }

    async completeLogin(user, isNewAccount) {
        this.currentUser = user;
        try {
            localStorage.setItem('reading_auth_session', JSON.stringify(user));
        } catch (e) {}

        if (this.dom.authPasswordInput) this.dom.authPasswordInput.value = '';
        this.loadUserBookmarksFromLocal();
        await this.syncUserFromCloud();
        this.updateAuthUI();
        this.closeAllDrawers();
        this.checkAndShowResumeBanner();

        if (this.dom.libraryModal?.classList.contains('open')) {
            this.renderBookshelf();
        }

        this.showToast(
            isNewAccount
                ? `Welcome, ${user.username}. You can now save reading bookmarks.`
                : `Welcome back, ${user.username}.`
        );
    }

    signOut() {
        if (typeof this._userSyncUnsubscribe === 'function') {
            this._userSyncUnsubscribe();
            this._userSyncUnsubscribe = null;
        }
        clearTimeout(this._progressSaveTimer);
        this.currentUser = null;
        this.userBookmarks = [];
        this.userProgress = {};
        try {
            localStorage.removeItem('reading_auth_session');
        } catch (e) {}
        this.hideResumeBanner();
        this.updateAuthUI();
        if (this.dom.bookmarksDrawer?.classList.contains('open')) {
            this.renderBookmarksDrawer();
        }
        if (this.dom.libraryModal?.classList.contains('open')) {
            this.renderBookshelf();
        }
        this.showToast('Signed out');
    }

    updateAuthUI() {
        const loggedIn = Boolean(this.currentUser);
        if (this.dom.authBtn) {
            this.dom.authBtn.classList.toggle('logged-in', loggedIn);
            this.dom.authBtn.title = loggedIn
                ? `Signed in as ${this.currentUser.username}`
                : 'Log in to save bookmarks';
        }
        if (this.dom.authDot) {
            this.dom.authDot.style.display = loggedIn ? 'inline-block' : 'none';
        }
        if (this.dom.authBtnText) {
            this.dom.authBtnText.textContent = loggedIn ? this.currentUser.username : 'Log In';
        }
        if (this.dom.bookmarkCountBadge) {
            this.dom.bookmarkCountBadge.textContent = loggedIn ? this.userBookmarks.length : 0;
        }
    }

    loadUserBookmarksFromLocal() {
        if (!this.currentUser) return;
        try {
            const rawBm = localStorage.getItem(`reading_user_bookmarks_${this.currentUser.key}`);
            this.userBookmarks = rawBm ? JSON.parse(rawBm) : [];
        } catch (e) {
            this.userBookmarks = [];
        }
        try {
            const rawProg = localStorage.getItem(`reading_user_progress_${this.currentUser.key}`);
            this.userProgress = rawProg ? JSON.parse(rawProg) : {};
        } catch (e) {
            this.userProgress = {};
        }
    }

    saveUserBookmarksToLocal() {
        if (!this.currentUser) return;
        try {
            localStorage.setItem(`reading_user_bookmarks_${this.currentUser.key}`, JSON.stringify(this.userBookmarks));
            localStorage.setItem(`reading_user_progress_${this.currentUser.key}`, JSON.stringify(this.userProgress));
        } catch (e) {}
    }

    async syncUserFromCloud() {
        if (!db || !this.currentUser) return;
        const userKey = this.currentUser.key;

        if (typeof this._userSyncUnsubscribe === 'function') {
            this._userSyncUnsubscribe();
            this._userSyncUnsubscribe = null;
        }

        const applyCloudUserData = (val) => {
            if (!val) return;
            if (val.bookmarks && typeof val.bookmarks === 'object') {
                this.userBookmarks = Object.values(val.bookmarks)
                    .filter(Boolean)
                    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
            } else {
                this.userBookmarks = [];
            }

            if (val.progress && typeof val.progress === 'object') {
                this.userProgress = val.progress;
            } else {
                this.userProgress = {};
            }

            this.saveUserBookmarksToLocal();
            this.updateAuthUI();

            if (this.dom.bookmarksDrawer?.classList.contains('open')) {
                this.renderBookmarksDrawer();
            }
            if (this.dom.libraryModal?.classList.contains('open')) {
                this.renderBookshelf();
            }
        };

        try {
            const snap = await get(ref(db, `reading_users/${userKey}`));
            if (snap.exists()) {
                applyCloudUserData(snap.val());
            }

            this._userSyncUnsubscribe = onValue(ref(db, `reading_users/${userKey}`), (snapshot) => {
                if (snapshot.exists()) {
                    applyCloudUserData(snapshot.val());
                }
            });
        } catch (err) {
            console.warn('Cloud bookmark sync warning:', err);
        }
    }

    getReadableBlockElements() {
        if (!this.dom.bodyContent) return [];
        return Array.from(this.dom.bodyContent.querySelectorAll('p, h1, h2, h3, h4, li, blockquote, figure'));
    }

    captureCurrentReadingPosition() {
        if (!this.currentBook) return null;

        const chap = this.currentBook.chapters?.[this.currentChapterIndex];
        const scrollH = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
        const scrollPercent = Math.min(1, Math.max(0, window.scrollY / scrollH));

        const blocks = this.getReadableBlockElements();
        let paragraphIndex = 0;
        let snippet = '';

        for (let i = 0; i < blocks.length; i++) {
            const rect = blocks[i].getBoundingClientRect();
            if (rect.bottom > 90) {
                paragraphIndex = i;
                snippet = (blocks[i].textContent || '').replace(/\s+/g, ' ').trim().slice(0, 110);
                break;
            }
        }

        if (!snippet && blocks.length > 0) {
            paragraphIndex = blocks.length - 1;
            snippet = (blocks[paragraphIndex].textContent || '').replace(/\s+/g, ' ').trim().slice(0, 110);
        }

        return {
            bookId: this.currentBook.id,
            bookTitle: this.currentBook.title,
            isWebArticle: Boolean(this.currentBook.isWebArticle),
            webLang: this.currentBook.language || 'de',
            chapterIndex: this.currentChapterIndex,
            chapterTitle: chap ? chap.title : `Chapter ${this.currentChapterIndex + 1}`,
            paragraphIndex,
            scrollPercent: Number(scrollPercent.toFixed(4)),
            scrollY: Math.round(window.scrollY),
            snippet,
            updatedAt: Date.now()
        };
    }

    async saveCurrentBookmark(note = '') {
        if (!this.currentUser) {
            this.openAuthModal('login');
            this.showToast('Please log in to save bookmarks');
            return;
        }
        if (!this.currentBook) return;

        const pos = this.captureCurrentReadingPosition();
        if (!pos) return;

        const bookmark = {
            ...pos,
            id: `bm_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            note: note.trim()
        };

        this.userBookmarks.unshift(bookmark);
        const safeBookKey = this.sanitizeFirebaseKey(pos.bookId);
        this.userProgress[safeBookKey] = pos;
        this.saveUserBookmarksToLocal();
        this.updateAuthUI();

        if (this.dom.bookmarkNoteInput) {
            this.dom.bookmarkNoteInput.value = '';
        }

        if (db) {
            try {
                await set(ref(db, `reading_users/${this.currentUser.key}/bookmarks/${bookmark.id}`), bookmark);
                await set(ref(db, `reading_users/${this.currentUser.key}/progress/${safeBookKey}`), pos);
            } catch (err) {
                console.warn('Could not sync bookmark to Firebase:', err);
            }
        }

        this.renderBookmarksDrawer();
        this.showToast(`Bookmarked "${bookmark.chapterTitle}" (${Math.round(bookmark.scrollPercent * 100)}%)`);
    }

    async deleteBookmark(bookmarkId) {
        if (!this.currentUser) return;
        this.userBookmarks = this.userBookmarks.filter(b => b.id !== bookmarkId);
        this.saveUserBookmarksToLocal();
        this.updateAuthUI();
        this.renderBookmarksDrawer();

        if (db) {
            try {
                await remove(ref(db, `reading_users/${this.currentUser.key}/bookmarks/${bookmarkId}`));
            } catch (err) {
                console.warn('Could not delete bookmark from Firebase:', err);
            }
        }
        this.showToast('Bookmark removed');
    }

    scheduleAutoSaveProgress() {
        if (!this.currentUser || !this.currentBook || this.currentBook.isWebArticle) return;
        clearTimeout(this._progressSaveTimer);
        this._progressSaveTimer = setTimeout(async () => {
            if (!this.currentUser || !this.currentBook || this.currentBook.isWebArticle) return;
            const pos = this.captureCurrentReadingPosition();
            if (!pos) return;
            const safeBookKey = this.sanitizeFirebaseKey(pos.bookId);
            this.userProgress[safeBookKey] = pos;
            this.saveUserBookmarksToLocal();

            if (db) {
                try {
                    await set(ref(db, `reading_users/${this.currentUser.key}/progress/${safeBookKey}`), pos);
                } catch (err) {
                    // Silent fail on background progress sync
                }
            }
        }, 1800);
    }

    getBestSavedSpotForBook(bookId) {
        if (!this.currentUser || !bookId) return null;
        const latestBookmark = this.userBookmarks.find(b => b.bookId === bookId);
        const safeBookKey = this.sanitizeFirebaseKey(bookId);
        const autoProg = this.userProgress[safeBookKey] || null;

        if (latestBookmark && autoProg) {
            return (latestBookmark.updatedAt || 0) >= (autoProg.updatedAt || 0) ? latestBookmark : autoProg;
        }
        return latestBookmark || autoProg;
    }

    checkAndShowResumeBanner() {
        if (!this.currentUser || !this.currentBook) {
            this.hideResumeBanner();
            return;
        }

        const spot = this.getBestSavedSpotForBook(this.currentBook.id);
        if (!spot) {
            this.hideResumeBanner();
            return;
        }

        const isMeaningfulSpot =
            spot.chapterIndex !== this.currentChapterIndex ||
            (spot.paragraphIndex || 0) > 1 ||
            (spot.scrollPercent || 0) > 0.04;

        if (!isMeaningfulSpot) {
            this.hideResumeBanner();
            return;
        }

        this._pendingResumeTarget = spot;
        const pct = Math.round((spot.scrollPercent || 0) * 100);
        if (this.dom.resumeBannerTitle) {
            this.dom.resumeBannerTitle.textContent = spot.note
                ? `Bookmark: ${spot.note}`
                : 'Continue where you stopped';
        }
        if (this.dom.resumeBannerDetail) {
            const snippetPart = spot.snippet ? ` — "${spot.snippet.slice(0, 55)}..."` : '';
            this.dom.resumeBannerDetail.textContent = `${spot.chapterTitle || `Chapter ${(spot.chapterIndex || 0) + 1}`} · ${pct}%${snippetPart}`;
        }
        if (this.dom.resumeBanner) {
            this.dom.resumeBanner.style.display = 'flex';
        }
    }

    hideResumeBanner() {
        this._pendingResumeTarget = null;
        if (this.dom.resumeBanner) {
            this.dom.resumeBanner.style.display = 'none';
        }
    }

    async jumpToBookmark(bookmark) {
        if (!bookmark) return;
        this.closeAllDrawers();
        this.hideResumeBanner();

        try {
            if (bookmark.isWebArticle) {
                await this.loadWikipediaArticle(bookmark.bookTitle, bookmark.webLang || 'de');
                if (typeof bookmark.chapterIndex === 'number' && bookmark.chapterIndex !== this.currentChapterIndex) {
                    this.renderChapter(bookmark.chapterIndex, { skipScrollTop: true });
                }
            } else if (!this.currentBook || this.currentBook.id !== bookmark.bookId) {
                await this.loadBook(bookmark.bookId, bookmark.chapterIndex || 0, {
                    skipScrollTop: true,
                    skipResumePrompt: true
                });
            } else if (this.currentChapterIndex !== (bookmark.chapterIndex || 0)) {
                this.renderChapter(bookmark.chapterIndex || 0, { skipScrollTop: true });
            }

            this.restoreReadingPosition(bookmark);
            const pct = Math.round((bookmark.scrollPercent || 0) * 100);
            this.showToast(`Returned to "${bookmark.chapterTitle || 'saved spot'}" (${pct}%)`);
        } catch (err) {
            console.error('Failed to jump to bookmark:', err);
            this.showToast('Could not jump to that bookmark.');
        }
    }

    restoreReadingPosition(pos) {
        if (!pos) return;
        requestAnimationFrame(() => {
            setTimeout(() => {
                const blocks = this.getReadableBlockElements();
                if (typeof pos.paragraphIndex === 'number' && blocks[pos.paragraphIndex]) {
                    const targetEl = blocks[pos.paragraphIndex];
                    const topOffset = targetEl.getBoundingClientRect().top + window.scrollY - 96;
                    window.scrollTo({ top: Math.max(0, topOffset), behavior: 'smooth' });
                    targetEl.classList.remove('bookmark-target-highlight');
                    void targetEl.offsetWidth;
                    targetEl.classList.add('bookmark-target-highlight');
                    setTimeout(() => targetEl.classList.remove('bookmark-target-highlight'), 2600);
                } else if (typeof pos.scrollPercent === 'number') {
                    const scrollH = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
                    window.scrollTo({ top: Math.round(pos.scrollPercent * scrollH), behavior: 'smooth' });
                }
                this.updateProgressBar();
            }, 90);
        });
    }

    renderBookmarksDrawer() {
        const isLoggedIn = Boolean(this.currentUser);
        if (this.dom.bookmarksGuestState) {
            this.dom.bookmarksGuestState.style.display = isLoggedIn ? 'none' : 'block';
        }
        if (this.dom.bookmarksUserState) {
            this.dom.bookmarksUserState.style.display = isLoggedIn ? 'block' : 'none';
        }
        if (!isLoggedIn) return;

        if (this.dom.bookmarksUserName) {
            this.dom.bookmarksUserName.textContent = this.currentUser.username;
        }

        const currentPos = this.captureCurrentReadingPosition();
        if (currentPos) {
            const pct = Math.round((currentPos.scrollPercent || 0) * 100);
            if (this.dom.bookmarkCurrentPercent) {
                this.dom.bookmarkCurrentPercent.textContent = `${pct}%`;
            }
            if (this.dom.bookmarkCurrentLocation) {
                this.dom.bookmarkCurrentLocation.textContent = `${currentPos.bookTitle} — ${currentPos.chapterTitle}`;
            }
            if (this.dom.bookmarkCurrentSnippet) {
                this.dom.bookmarkCurrentSnippet.textContent = currentPos.snippet
                    ? `"${currentPos.snippet}..."`
                    : 'Top of chapter';
            }
        }

        if (!this.dom.bookmarksList) return;
        this.dom.bookmarksList.innerHTML = '';

        if (this.userBookmarks.length === 0) {
            this.dom.bookmarksList.innerHTML = `
                <div class="empty-state" style="padding: 2rem 0.5rem;">
                    <p>No bookmarks saved yet.</p>
                    <p style="font-size: 0.78rem; margin-top: 0.35rem;">Use "Bookmark This Spot" above to mark your exact passage and return anytime.</p>
                </div>
            `;
            return;
        }

        const currentBookId = this.currentBook?.id;
        const currentBookBms = this.userBookmarks.filter(b => b.bookId === currentBookId);
        const otherBookBms = this.userBookmarks.filter(b => b.bookId !== currentBookId);

        const renderSection = (title, items) => {
            if (items.length === 0) return;
            const heading = document.createElement('div');
            heading.className = 'bookmarks-section-title';
            heading.textContent = title;
            this.dom.bookmarksList.appendChild(heading);

            items.forEach(bm => {
                const card = document.createElement('div');
                card.className = 'bookmark-card';
                const pct = Math.round((bm.scrollPercent || 0) * 100);
                const dateStr = bm.updatedAt
                    ? new Date(bm.updatedAt).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
                    : '';

                card.innerHTML = `
                    <div class="bookmark-card-top">
                        <div>
                            <div class="bookmark-card-book">${this.escapeHtml(bm.bookTitle)}</div>
                            <div class="bookmark-card-chapter">${this.escapeHtml(bm.chapterTitle)} · ${pct}%</div>
                        </div>
                        <button class="popup-mini-btn bookmark-del-btn" title="Remove bookmark" type="button">✕</button>
                    </div>
                    ${bm.note ? `<div class="bookmark-card-note">${this.escapeHtml(bm.note)}</div>` : ''}
                    ${bm.snippet ? `<div class="bookmark-card-snippet">"${this.escapeHtml(bm.snippet)}..."</div>` : ''}
                    <div class="bookmark-card-meta">
                        <span>${this.escapeHtml(dateStr)}</span>
                        <span class="bookmark-card-jump">Jump to spot →</span>
                    </div>
                `;

                card.querySelector('.bookmark-del-btn')?.addEventListener('click', (e) => {
                    e.stopPropagation();
                    this.deleteBookmark(bm.id);
                });

                card.addEventListener('click', () => {
                    this.jumpToBookmark(bm);
                });

                this.dom.bookmarksList.appendChild(card);
            });
        };

        renderSection('This Book', currentBookBms);
        renderSection(currentBookBms.length > 0 ? 'Other Books' : 'Saved Bookmarks', otherBookBms);
    }

    showToast(message) {
        if (!this.dom.toast) return;
        this.dom.toast.textContent = message;
        this.dom.toast.classList.add('show');
        clearTimeout(this._toastTimer);
        this._toastTimer = setTimeout(() => {
            this.dom.toast.classList.remove('show');
        }, 2500);
    }
}

// Auto-initialize when loaded
let readingAppInstance = null;
function startReadingApp() {
    if (document.getElementById('reading-app') && !readingAppInstance) {
        readingAppInstance = new ReadingApp();
        readingAppInstance.init();
        window.readingApp = readingAppInstance;
    }
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', startReadingApp);
} else {
    startReadingApp();
}

export default ReadingApp;
