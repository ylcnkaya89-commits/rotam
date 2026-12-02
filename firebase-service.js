// ==========================================
// ROTAM FIREBASE CLOUD MEMBERSHIP & SYNC SERVICE
// Cloud Authentication & Cross-Device Route Sync (Firestore)
// ==========================================

const RotamCloud = {
  auth: null,
  db: null,
  currentUser: null,
  isConfigured: false,
  authResolved: false,
  _postAuthBootDone: false,
  _authSafetyTimer: null,
  _activeAuthTab: 'login',
  TRIAL_DURATION_MS: 60 * 1000,
  TRIAL_START_KEY: 'rotam_guest_trial_started_at',
  TRIAL_EXHAUSTED_KEY: 'rotam_guest_trial_exhausted',
  _trialInterval: null,
  _trialWarned10s: false,
  _trialExpiryAnnounced: false,

  // Projenin Varsayılan Firebase Yapılandırması (rotam-motor)
  DEFAULT_CONFIG: {
    apiKey: "AIzaSyAIvYjl4x2Yq81kpE9RATMbi8-dK49k_p0",
    authDomain: "rotam-motor.firebaseapp.com",
    projectId: "rotam-motor",
    storageBucket: "rotam-motor.firebasestorage.app",
    messagingSenderId: "424182078836",
    appId: "1:424182078836:web:14acdc23bf45ef1ec96021",
    measurementId: "G-5JN6LPJ6PC"
  },

  // Default / Stored Firebase Configuration
  getConfig() {
    try {
      const saved = localStorage.getItem('rotam_firebase_config');
      if (saved) return JSON.parse(saved);
    } catch (e) {
      console.warn('RotamCloud config parse error:', e);
    }
    return this.DEFAULT_CONFIG;
  },

  saveConfig(config) {
    if (!config || !config.apiKey || !config.projectId) {
      throw new Error('Geçersiz Firebase yapılandırması. apiKey ve projectId gereklidir.');
    }
    localStorage.setItem('rotam_firebase_config', JSON.stringify(config));
    this.init();
    return true;
  },

  isAuthenticated() {
    return Boolean(this.currentUser);
  },

  getTrialRemainingMs() {
    if (this.currentUser) return Infinity;
    try {
      if (localStorage.getItem(this.TRIAL_EXHAUSTED_KEY) === '1') return 0;
      const raw = localStorage.getItem(this.TRIAL_START_KEY);
      if (!raw) return this.TRIAL_DURATION_MS;
      let startedAt = Number(raw);
      if (!Number.isFinite(startedAt) || startedAt <= 0 || startedAt > Date.now()) {
        startedAt = Date.now();
        localStorage.setItem(this.TRIAL_START_KEY, String(startedAt));
      }
      const remaining = Math.max(0, this.TRIAL_DURATION_MS - (Date.now() - startedAt));
      if (remaining <= 0) {
        localStorage.setItem(this.TRIAL_EXHAUSTED_KEY, '1');
      }
      return remaining;
    } catch (e) {
      return this.TRIAL_DURATION_MS;
    }
  },

  ensureTrialStarted() {
    if (this.currentUser) return;
    try {
      if (localStorage.getItem(this.TRIAL_EXHAUSTED_KEY) === '1') return;
      if (!localStorage.getItem(this.TRIAL_START_KEY)) {
        localStorage.setItem(this.TRIAL_START_KEY, String(Date.now()));
      }
    } catch (e) {}
  },

  isAccessAllowed() {
    if (this.currentUser) return true;
    return this.getTrialRemainingMs() > 0;
  },

  stopTrialTimer() {
    if (this._trialInterval) {
      clearInterval(this._trialInterval);
      this._trialInterval = null;
    }
    const badge = document.getElementById('trial-countdown-badge');
    if (badge) badge.classList.add('hidden');
  },

  updateTrialUI() {
    const badge = document.getElementById('trial-countdown-badge');
    if (!badge) return;
    if (this.currentUser) {
      badge.classList.add('hidden');
      return;
    }
    const remMs = this.getTrialRemainingMs();
    if (remMs <= 0) {
      badge.classList.remove('hidden', 'bg-amber-500/20', 'text-amber-300', 'border-amber-500/40');
      badge.classList.add('bg-rose-500/25', 'text-rose-300', 'border-rose-500/50');
      badge.textContent = '00:00';
      const noticeEl = document.getElementById('auth-gate-mandatory-notice-text');
      if (noticeEl) {
        const isEn = (window.state && window.state.lang === 'en');
        noticeEl.textContent = isEn
          ? 'Your 1-minute guest preview has ended. Sign in or create a free account to continue using ROTAM.'
          : '1 dakikalık deneme kullanım süreniz doldu. ROTAM\'ı kullanmaya devam etmek için üye girişi yapın veya ücretsiz üye olun.';
      }
      return;
    }
    const totalSec = Math.ceil(remMs / 1000);
    const mins = String(Math.floor(totalSec / 60)).padStart(2, '0');
    const secs = String(totalSec % 60).padStart(2, '0');
    badge.textContent = `${mins}:${secs}`;
    badge.classList.remove('hidden');

    if (totalSec <= 10) {
      badge.classList.remove('bg-amber-500/20', 'text-amber-300', 'border-amber-500/40');
      badge.classList.add('bg-rose-500/25', 'text-rose-300', 'border-rose-500/50', 'animate-pulse');
    } else {
      badge.classList.remove('bg-rose-500/25', 'text-rose-300', 'border-rose-500/50', 'animate-pulse');
      badge.classList.add('bg-amber-500/20', 'text-amber-300', 'border-amber-500/40');
    }

    // Modal açıkken içindeki uyarı metnini de canlı güncelle
    const noticeEl = document.getElementById('auth-gate-mandatory-notice-text');
    if (noticeEl) {
      const isEn = (window.state && window.state.lang === 'en');
      noticeEl.textContent = isEn
        ? `Free preview: ${mins}:${secs} remaining. Sign in or create a free account anytime.`
        : `Ücretsiz kullanım süresi: ${mins}:${secs} kaldı. Dilediğiniz an ücretsiz üye olabilirsiniz.`;
    }
  },

  startTrialTimer() {
    if (this.currentUser) {
      this.stopTrialTimer();
      return;
    }
    this.ensureTrialStarted();
    this.updateTrialUI();

    if (this._trialInterval) return;

    this._trialInterval = setInterval(() => {
      if (this.currentUser) {
        this.stopTrialTimer();
        return;
      }
      const remMs = this.getTrialRemainingMs();
      this.updateTrialUI();

      if (remMs <= 10000 && remMs > 0 && !this._trialWarned10s) {
        this._trialWarned10s = true;
        if (typeof showToast === 'function') {
          const isEn = (window.state && window.state.lang === 'en');
          showToast(
            isEn
              ? '⏳ 10 seconds left in your free preview. Sign up to continue riding!'
              : '⏳ Ücretsiz deneme sürenizin dolmasına 10 saniye kaldı. Devam etmek için üye olun!',
            'warning'
          );
        }
      }

      if (remMs <= 0) {
        this.stopTrialTimer();
        this.enforceAuthGate();
        if (!this._trialExpiryAnnounced && typeof showToast === 'function') {
          this._trialExpiryAnnounced = true;
          const isEn = (window.state && window.state.lang === 'en');
          showToast(
            isEn
              ? '1-minute preview ended. Please sign in or sign up to continue.'
              : '1 dakikalık deneme süreniz doldu. Devam etmek için üye girişi yapın.',
            'info'
          );
        }
      }
    }, 500);
  },

  onSplashDismissed() {
    if (this.currentUser) {
      this._onPostAuthUnlock();
      return;
    }
    if (this.getTrialRemainingMs() > 0) {
      this.ensureTrialStarted();
      this.startTrialTimer();
      this.enforceAuthGate();
      if (typeof proactivelyWarmUserLocation === 'function') {
        proactivelyWarmUserLocation();
      }
    } else {
      this.enforceAuthGate();
    }
  },

  init() {
    if (this._authSafetyTimer) {
      clearTimeout(this._authSafetyTimer);
      this._authSafetyTimer = null;
    }

    if (typeof firebase === 'undefined') {
      console.warn('Firebase SDK henüz yüklenmedi.');
      this.isConfigured = false;
      this.authResolved = true;
      this.currentUser = null;
      this.enforceAuthGate();
      if (this.getTrialRemainingMs() > 0) {
        this.startTrialTimer();
      } else {
        this.showAuthError(
          (window.state && window.state.lang === 'en')
            ? 'Membership service could not be loaded. Check your internet connection and tap Retry.'
            : 'Üyelik servisi yüklenemedi. Lütfen internet bağlantınızı kontrol edip Yeniden Dene butonuna basın.',
          true
        );
      }
      return;
    }

    const config = this.getConfig();
    if (!config || !config.apiKey) {
      this.isConfigured = false;
      this.authResolved = true;
      this.currentUser = null;
      this.enforceAuthGate();
      if (this.getTrialRemainingMs() <= 0) {
        this.showAuthError(
          (window.state && window.state.lang === 'en')
            ? 'Cloud authentication configuration is missing.'
            : 'Üyelik sistemi yapılandırması bulunamadı.',
          true
        );
      }
      return;
    }

    // Deneme süresi daha önce dolmuşsa açılışta oturum çözülene kadar kilitli tut
    this.authResolved = false;
    if (this.getTrialRemainingMs() <= 0) {
      this.enforceAuthGate();
    } else {
      this.updateHeaderUI();
    }

    this._authSafetyTimer = setTimeout(() => {
      if (!this.authResolved) {
        this.authResolved = true;
        this.enforceAuthGate();
      }
    }, 4500);

    try {
      if (!firebase.apps.length) {
        firebase.initializeApp(config);
      }
      this.auth = firebase.auth();
      this.db = firebase.firestore();
      this.isConfigured = true;

      // Listen for authentication changes
      this.auth.onAuthStateChanged((user) => {
        if (this._authSafetyTimer) {
          clearTimeout(this._authSafetyTimer);
          this._authSafetyTimer = null;
        }
        this.authResolved = true;
        this.currentUser = user;
        this.enforceAuthGate();
        if (user) {
          console.log('RotamCloud: Kullanıcı aktif:', user.email);
          this.stopTrialTimer();
          this.syncUserProfile(user);
          this.syncCloudRoutesToLocal();
          this._onPostAuthUnlock();
        } else if (!document.getElementById('splash-screen')) {
          if (this.getTrialRemainingMs() > 0) {
            this.startTrialTimer();
          }
        }
      });
    } catch (err) {
      console.error('RotamCloud başlatma hatası:', err);
      this.isConfigured = false;
      this.authResolved = true;
      this.currentUser = null;
      this.enforceAuthGate();
      if (this.getTrialRemainingMs() <= 0) {
        this.showAuthError(this.formatError(err), true);
      }
    }
  },

  retryInit() {
    this.clearAuthError();
    if (typeof firebase === 'undefined') {
      window.location.reload();
      return;
    }
    this.init();
  },

  enforceAuthGate() {
    const shellIds = ['app-header', 'main-app-shell', 'mobile-bottom-nav'];
    const closeBtn = document.getElementById('btn-close-user-auth');
    const mandatoryBanner = document.getElementById('auth-gate-mandatory-banner');
    const noticeEl = document.getElementById('auth-gate-mandatory-notice-text');
    const loadingPane = document.getElementById('auth-pane-loading');
    const tabsContainer = document.getElementById('auth-tabs-container');
    const modal = document.getElementById('modal-user-auth');
    const isEn = (window.state && window.state.lang === 'en');

    // Üye girişi yapılmış VEYA 1 dakikalık ilk kullanım süresi henüz dolmamışsa uygulama açık kalır
    if (this.currentUser || (this.getTrialRemainingMs() > 0 && (this.authResolved || !document.getElementById('splash-screen')))) {
      document.body.classList.remove('auth-locked');
      shellIds.forEach(id => {
        const el = document.getElementById(id);
        if (el) {
          el.inert = false;
          el.removeAttribute('aria-hidden');
        }
      });

      if (closeBtn) closeBtn.classList.remove('hidden');
      if (loadingPane) loadingPane.classList.add('hidden');

      if (this.currentUser) {
        this.stopTrialTimer();
        if (mandatoryBanner) mandatoryBanner.classList.add('hidden');
        if (modal && !modal.classList.contains('hidden')) {
          const paneProfile = document.getElementById('auth-pane-profile');
          if (!paneProfile || paneProfile.classList.contains('hidden')) {
            this.closeModal(true);
          }
        }
      } else {
        // Aktif deneme modunda, modal yalnızca kullanıcı tıkladığında açık kalır
        if (mandatoryBanner) mandatoryBanner.classList.remove('hidden');
        this.updateTrialUI();
      }
      this.updateHeaderUI();
      return;
    }

    // Süre doldu ve üye oturumu yok -> Tüm uygulama kilitli
    this._postAuthBootDone = false;
    this.stopTrialTimer();
    document.body.classList.add('auth-locked');
    shellIds.forEach(id => {
      const el = document.getElementById(id);
      if (el) {
        el.inert = true;
        el.setAttribute('aria-hidden', 'true');
      }
    });

    if (typeof LiveNavigation !== 'undefined' && LiveNavigation.isActive && typeof LiveNavigation.stop === 'function') {
      LiveNavigation.stop(false);
    }
    if (typeof RotamMotionFocus !== 'undefined' && typeof RotamMotionFocus.stop === 'function') {
      RotamMotionFocus.stop();
    }

    // Kilit arkasındaki açık modalları/çekmeceleri kapat
    [
      'modal-driver-hub', 'modal-discover', 'modal-saved-routes', 'modal-save-route',
      'modal-convoy', 'modal-admin', 'modal-admin-auth', 'modal-admin-change-pass',
      'modal-place-detail', 'modal-ride-summary', 'modal-start-ride-choice',
      'modal-location-picker', 'modal-gpx-import', 'rotam-manual-waypoint-modal',
      'rotam-set-special-modal'
    ].forEach(id => document.getElementById(id)?.classList.add('hidden'));
    if (typeof closeRightPanel === 'function') closeRightPanel();

    if (closeBtn) closeBtn.classList.add('hidden');
    if (mandatoryBanner) mandatoryBanner.classList.remove('hidden');
    if (noticeEl) {
      noticeEl.textContent = isEn
        ? 'Your 1-minute guest preview has ended. Sign in or create a free account to continue using ROTAM.'
        : '1 dakikalık deneme kullanım süreniz doldu. ROTAM\'ı kullanmaya devam etmek için üye girişi yapın veya ücretsiz üye olun.';
    }
    if (modal) modal.classList.remove('hidden');

    if (!this.authResolved) {
      if (loadingPane) loadingPane.classList.remove('hidden');
      if (tabsContainer) tabsContainer.classList.add('hidden');
      ['auth-pane-login', 'auth-pane-register', 'auth-pane-profile'].forEach(id => {
        document.getElementById(id)?.classList.add('hidden');
      });
    } else {
      if (loadingPane) loadingPane.classList.add('hidden');
      switchUserAuthTab(this._activeAuthTab === 'register' ? 'register' : 'login');
    }

    this.updateHeaderUI();
    if (typeof initIcons === 'function') initIcons();
  },

  _onPostAuthUnlock() {
    if (this._postAuthBootDone || !this.currentUser) return;
    this._postAuthBootDone = true;

    // Konvoy sürücü adını üye adıyla güncelle
    if (typeof RotamConvoy !== 'undefined' && RotamConvoy.currentUser) {
      const savedName = localStorage.getItem('rotam_convoy_name');
      if (!savedName && (this.currentUser.displayName || this.currentUser.email)) {
        RotamConvoy.currentUser.name = this.currentUser.displayName || this.currentUser.email.split('@')[0];
      }
    }

    if (typeof map !== 'undefined' && map) {
      setTimeout(() => map.invalidateSize(), 120);
    }

    // Splash kalktıktan sonra GPS konum ısınmasını başlat
    if (!document.getElementById('splash-screen') && typeof proactivelyWarmUserLocation === 'function') {
      proactivelyWarmUserLocation();
    }

    // URL parametresi ile ?admin istenmişse giriş sonrası aç
    try {
      const urlParams = new URLSearchParams(window.location.search);
      if (urlParams.has('admin') && typeof openAdminModal === 'function') {
        setTimeout(() => openAdminModal(false, 'analytics'), 350);
      }
    } catch (e) {}
  },

  // Update Top Header User Button UI
  updateHeaderUI() {
    const btnLabel = document.getElementById('user-auth-btn-label');
    const btnTrigger = document.getElementById('btn-user-auth-trigger');
    const userBadge = document.getElementById('user-auth-status-indicator');

    if (!btnLabel) return;

    if (this.currentUser) {
      const displayName = this.currentUser.displayName || this.currentUser.email?.split('@')[0] || 'Kullanıcı';
      btnLabel.textContent = displayName;
      if (btnTrigger) {
        btnTrigger.classList.remove('text-amber-300', 'border-amber-500/30');
        btnTrigger.classList.add('text-emerald-300', 'border-emerald-500/40', 'bg-emerald-950/40');
      }
      if (userBadge) {
        userBadge.classList.remove('hidden');
      }
    } else {
      const isEn = (window.state && window.state.lang === 'en');
      btnLabel.textContent = isEn ? 'Login' : 'Giriş Yap';
      if (btnTrigger) {
        btnTrigger.classList.remove('text-emerald-300', 'border-emerald-500/40', 'bg-emerald-950/40');
        btnTrigger.classList.add('text-amber-300', 'border-amber-500/30');
      }
      if (userBadge) {
        userBadge.classList.add('hidden');
      }
      this.updateTrialUI();
    }
    if (typeof initIcons === 'function') initIcons();
  },

  // E-Posta & Şifre ile Giriş
  async loginWithEmail(email, password) {
    if (!this.checkConfig()) return false;
    const btn = document.getElementById('auth-login-submit-btn');
    if (btn) btn.disabled = true;
    try {
      const cred = await this.auth.signInWithEmailAndPassword(email, password);
      this.currentUser = cred.user;
      this.authResolved = true;
      showToast(`Hoş geldiniz, ${cred.user.displayName || cred.user.email} 👋`, 'success');
      this.enforceAuthGate();
      this.closeModal(true);
      this._onPostAuthUnlock();
      return true;
    } catch (err) {
      this.showAuthError(this.formatError(err));
      return false;
    } finally {
      if (btn) btn.disabled = false;
    }
  },

  // E-Posta & Şifre ile Yeni Kayıt
  async registerWithEmail(name, email, password) {
    if (!this.checkConfig()) return false;
    const btn = document.getElementById('auth-reg-submit-btn');
    if (btn) btn.disabled = true;
    try {
      const cred = await this.auth.createUserWithEmailAndPassword(email, password);
      if (name && cred.user) {
        await cred.user.updateProfile({ displayName: name });
      }
      this.currentUser = cred.user;
      this.authResolved = true;
      showToast(`Hesabınız başarıyla oluşturuldu! Hoş geldiniz 🎉`, 'success');
      this.enforceAuthGate();
      this.closeModal(true);
      this._onPostAuthUnlock();
      return true;
    } catch (err) {
      this.showAuthError(this.formatError(err));
      return false;
    } finally {
      if (btn) btn.disabled = false;
    }
  },

  // Google ile Tek Tık Giriş (OAuth Popup)
  async loginWithGoogle() {
    if (!this.checkConfig()) return false;
    try {
      const provider = new firebase.auth.GoogleAuthProvider();
      const result = await this.auth.signInWithPopup(provider);
      this.currentUser = result.user;
      this.authResolved = true;
      showToast(`Google ile giriş yapıldı: ${result.user.displayName || result.user.email} 🚀`, 'success');
      this.enforceAuthGate();
      this.closeModal(true);
      this._onPostAuthUnlock();
      return true;
    } catch (err) {
      this.showAuthError(this.formatError(err));
      return false;
    }
  },

  // Şifremi Unuttum (Sıfırlama E-postası)
  async resetPassword(email) {
    if (!this.checkConfig()) return false;
    try {
      await this.auth.sendPasswordResetEmail(email);
      showToast('Şifre sıfırlama bağlantısı e-posta adresinize gönderildi ✉️', 'info');
      return true;
    } catch (err) {
      this.showAuthError(this.formatError(err));
      return false;
    }
  },

  // Oturumu Kapat -> Uygulamayı tekrar kilitle
  async logout() {
    if (!this.auth) return;
    try {
      await this.auth.signOut();
      this.currentUser = null;
      this.authResolved = true;
      this._activeAuthTab = 'login';
      try { localStorage.setItem(this.TRIAL_EXHAUSTED_KEY, '1'); } catch (e) {}
      this.enforceAuthGate();
      showToast(
        (window.state && window.state.lang === 'en')
          ? 'Signed out. Please sign in to continue using ROTAM.'
          : 'Oturum kapatıldı. Devam etmek için lütfen üye girişi yapın.',
        'info'
      );
    } catch (err) {
      showToast('Çıkış yapılırken hata oluştu.', 'error');
    }
  },

  // Firestore: Rota Kaydetme
  async saveCloudRoute(routeData) {
    if (!this.currentUser || !this.db) return false;
    try {
      const docRef = this.db.collection('users').doc(this.currentUser.uid).collection('routes').doc(routeData.id || String(Date.now()));
      await docRef.set({
        ...routeData,
        userId: this.currentUser.uid,
        updatedAt: firebase.firestore.FieldValue.serverTimestamp()
      }, { merge: true });
      console.log('RotamCloud: Rota buluta kaydedildi:', routeData.id);
      return true;
    } catch (err) {
      console.warn('RotamCloud: Buluta kaydetme hatası (yerelde saklandı):', err);
      return false;
    }
  },

  // Firestore: Rota Silme
  async deleteCloudRoute(routeId) {
    if (!this.currentUser || !this.db) return false;
    try {
      await this.db.collection('users').doc(this.currentUser.uid).collection('routes').doc(routeId).delete();
      console.log('RotamCloud: Rota buluttan silindi:', routeId);
      return true;
    } catch (err) {
      console.warn('RotamCloud: Buluttan silme hatası:', err);
      return false;
    }
  },

  // Firestore: Buluttaki Rotaları Çek ve Yerel Hafıza ile Birleştir
  async syncCloudRoutesToLocal() {
    if (!this.currentUser || !this.db) return;
    try {
      const snap = await this.db.collection('users').doc(this.currentUser.uid).collection('routes').get();
      if (snap.empty) return;

      const cloudRoutes = [];
      snap.forEach(doc => cloudRoutes.push(doc.data()));

      let localRoutes = [];
      try {
        const raw = localStorage.getItem('rotam_saved_routes');
        if (raw) localRoutes = JSON.parse(raw);
      } catch (e) {}

      // Birleştir (Cloud + Local, ID'ye göre tekil)
      const mergedMap = new Map();
      localRoutes.forEach(r => mergedMap.set(r.id, r));
      cloudRoutes.forEach(r => mergedMap.set(r.id, r));

      const mergedList = Array.from(mergedMap.values());
      localStorage.setItem('rotam_saved_routes', JSON.stringify(mergedList));

      console.log(`RotamCloud: ${cloudRoutes.length} bulut rotası eşitlendi.`);
      if (typeof renderSavedRoutesList === 'function') {
        renderSavedRoutesList();
      }
    } catch (err) {
      console.warn('RotamCloud eşitleme hatası:', err);
    }
  },

  // Firestore: Kullanıcı Profilini Yedekle (Admin Panelinde listeleme için)
  async syncUserProfile(user) {
    if (!user || !this.db) return;
    try {
      const userRef = this.db.collection('users').doc(user.uid);
      const doc = await userRef.get();
      const now = new Date().toISOString();
      const profileData = {
        uid: user.uid,
        email: user.email || '',
        displayName: user.displayName || user.email?.split('@')[0] || 'Sürücü',
        photoURL: user.photoURL || '',
        provider: user.providerData?.[0]?.providerId || 'password',
        lastLoginAt: now
      };
      if (!doc.exists) {
        profileData.createdAt = now;
      }
      await userRef.set(profileData, { merge: true });
    } catch (err) {
      console.warn('RotamCloud profil senkronizasyon hatası:', err);
    }
  },

  checkConfig() {
    if (!this.isConfigured || !this.auth) {
      this.showAuthError('Bulut servisine bağlanılamadı. Lütfen internet bağlantınızı kontrol edin.');
      return false;
    }
    return true;
  },

  showAuthError(msg, allowRetry = false) {
    const errEl = document.getElementById('user-auth-error-text');
    const errBox = document.getElementById('user-auth-error-box');
    const retryBtn = document.getElementById('auth-retry-init-btn');
    if (retryBtn) retryBtn.classList.toggle('hidden', !allowRetry);
    if (errEl && errBox) {
      errEl.textContent = msg;
      errBox.classList.remove('hidden');
    } else {
      showToast(msg, 'error');
    }
  },

  clearAuthError() {
    const errBox = document.getElementById('user-auth-error-box');
    const retryBtn = document.getElementById('auth-retry-init-btn');
    if (errBox) errBox.classList.add('hidden');
    if (retryBtn) retryBtn.classList.add('hidden');
  },

  formatError(err) {
    const code = err.code || '';
    switch (code) {
      case 'auth/user-not-found':
      case 'auth/wrong-password':
      case 'auth/invalid-credential':
        return 'E-posta veya şifre hatalı.';
      case 'auth/email-already-in-use':
        return 'Bu e-posta adresi zaten kullanımda.';
      case 'auth/weak-password':
        return 'Şifre çok zayıf. En az 6 karakter girin.';
      case 'auth/invalid-email':
        return 'Geçerli bir e-posta adresi yazın.';
      case 'auth/popup-closed-by-user':
        return 'Google giriş penceresi kapatıldı.';
      case 'auth/popup-blocked':
      case 'auth/operation-not-supported-in-this-environment':
        return 'Bu ortamda Google açılır penceresi desteklenmiyor. Lütfen E-Posta & Şifre ile giriş yapın veya üye olun.';
      case 'auth/network-request-failed':
        return 'Ağ bağlantısı hatası. İnternet bağlantınızı kontrol edin.';
      case 'auth/too-many-requests':
        return 'Çok fazla başarısız deneme yapıldı. Lütfen biraz bekleyip tekrar deneyin.';
      case 'auth/unauthorized-domain':
        return 'Bu alan adı Firebase konsolunda yetkilendirilmemiş. Firebase Console > Authentication > Settings > Authorized domains bölümüne ylcnkaya89-commits.github.io alan adını ekleyin.';
      case 'auth/operation-not-allowed':
        return 'Bu giriş yöntemi Firebase Console üzerinde aktif değil. Authentication > Sign-in method sekmesinden aktifleştirin.';
      default:
        return err.message || 'Giriş işlemi başarısız oldu.';
    }
  },

  closeModal(force = false) {
    if (!this.isAccessAllowed() && !force) {
      const card = document.getElementById('user-auth-card');
      if (card) {
        card.classList.remove('auth-gate-shake');
        void card.offsetWidth;
        card.classList.add('auth-gate-shake');
      }
      this.showAuthError(
        (window.state && window.state.lang === 'en')
          ? 'Your 1-minute preview has ended. Please sign in or create an account to continue.'
          : '1 dakikalık deneme süreniz doldu. ROTAM uygulamasını kullanabilmek için üye girişi yapmanız zorunludur.'
      );
      return false;
    }
    const modal = document.getElementById('modal-user-auth');
    if (modal) modal.classList.add('hidden');
    this.clearAuthError();
    return true;
  },

  openConfigTab() {
    switchUserAuthTab('login');
  }
};

window.RotamCloud = RotamCloud;

// UI Modal Controller Functions
function openUserAuthModal(forceGate = false) {
  const modal = document.getElementById('modal-user-auth');
  if (!modal) return;
  modal.classList.remove('hidden');
  RotamCloud.clearAuthError();

  const closeBtn = document.getElementById('btn-close-user-auth');
  const mandatoryBanner = document.getElementById('auth-gate-mandatory-banner');

  if (RotamCloud.currentUser && !forceGate) {
    if (closeBtn) closeBtn.classList.remove('hidden');
    if (mandatoryBanner) mandatoryBanner.classList.add('hidden');
    switchUserAuthTab('profile');
  } else {
    const canDismissDuringTrial = RotamCloud.isAccessAllowed() && !forceGate;
    if (closeBtn) closeBtn.classList.toggle('hidden', !canDismissDuringTrial);
    if (mandatoryBanner) mandatoryBanner.classList.remove('hidden');
    RotamCloud.updateTrialUI();
    switchUserAuthTab(RotamCloud._activeAuthTab === 'register' ? 'register' : 'login');
  }

  if (typeof initIcons === 'function') initIcons();
}

function closeUserAuthModal(force = false) {
  return RotamCloud.closeModal(force);
}

function switchUserAuthTab(tab) {
  RotamCloud.clearAuthError();
  if (tab === 'login' || tab === 'register') {
    RotamCloud._activeAuthTab = tab;
  }
  const tabsContainer = document.getElementById('auth-tabs-container');
  const tabLogin = document.getElementById('auth-tab-login');
  const tabRegister = document.getElementById('auth-tab-register');

  const paneLogin = document.getElementById('auth-pane-login');
  const paneRegister = document.getElementById('auth-pane-register');
  const paneProfile = document.getElementById('auth-pane-profile');
  const paneLoading = document.getElementById('auth-pane-loading');

  // Hide all panes
  [paneLogin, paneRegister, paneProfile, paneLoading].forEach(p => p?.classList.add('hidden'));

  // Tab button classes
  const btnClassInactive = 'flex-1 py-1.5 rounded-lg font-semibold text-xs text-slate-400 hover:text-white transition-all text-center';
  const btnClassActive = 'flex-1 py-1.5 rounded-lg font-bold text-xs bg-amber-500/20 text-amber-300 border border-amber-500/40 transition-all text-center';

  if (tabLogin) tabLogin.className = btnClassInactive;
  if (tabRegister) tabRegister.className = btnClassInactive;

  if (tab === 'profile' && RotamCloud.currentUser) {
    if (tabsContainer) tabsContainer.classList.add('hidden');
    paneProfile?.classList.remove('hidden');

    const nameEl = document.getElementById('user-profile-name');
    const emailEl = document.getElementById('user-profile-email');
    if (nameEl) nameEl.textContent = RotamCloud.currentUser.displayName || 'Sürücü';
    if (emailEl) emailEl.textContent = RotamCloud.currentUser.email || '';
  } else {
    if (tabsContainer) tabsContainer.classList.remove('hidden');
    if (tab === 'register') {
      paneRegister?.classList.remove('hidden');
      if (tabRegister) tabRegister.className = btnClassActive;
    } else {
      paneLogin?.classList.remove('hidden');
      if (tabLogin) tabLogin.className = btnClassActive;
    }
  }

  if (typeof initIcons === 'function') initIcons();
}

function handleUserLoginSubmit(e) {
  e.preventDefault();
  const email = document.getElementById('auth-login-email')?.value.trim();
  const pass = document.getElementById('auth-login-pass')?.value;
  if (!email || !pass) {
    RotamCloud.showAuthError('Lütfen e-posta ve şifrenizi girin.');
    return;
  }
  RotamCloud.loginWithEmail(email, pass);
}

function handleUserRegisterSubmit(e) {
  e.preventDefault();
  const name = document.getElementById('auth-reg-name')?.value.trim();
  const email = document.getElementById('auth-reg-email')?.value.trim();
  const pass = document.getElementById('auth-reg-pass')?.value;
  if (!email || !pass) {
    RotamCloud.showAuthError('Lütfen tüm zorunlu alanları doldurun.');
    return;
  }
  if (pass.length < 6) {
    RotamCloud.showAuthError('Şifre en az 6 karakter olmalıdır.');
    return;
  }
  RotamCloud.registerWithEmail(name, email, pass);
}

function handleUserPasswordReset() {
  const email = document.getElementById('auth-login-email')?.value.trim();
  if (!email) {
    RotamCloud.showAuthError('Lütfen şifre sıfırlama linki göndermek istediğiniz e-posta adresini yazın.');
    return;
  }
  RotamCloud.resetPassword(email);
}

function handleFirebaseConfigSave(e) {
  saveAdminFirebaseConfig(e);
}

// ==========================================
// YÖNETİCİ PANELİ (ADMIN) FIREBASE KONTROLCÜSÜ
// ==========================================
function populateAdminFirebaseTab() {
  const input = document.getElementById('admin-firebase-config-input');
  const projBadge = document.getElementById('admin-firebase-proj-id');
  const statusBadge = document.getElementById('admin-firebase-status-badge');
  const authBadge = document.getElementById('admin-firebase-auth-badge');
  const dbBadge = document.getElementById('admin-firebase-db-badge');

  const config = RotamCloud.getConfig();
  if (input && config) {
    input.value = JSON.stringify(config, null, 2);
  }
  if (projBadge) {
    projBadge.textContent = config?.projectId || 'Yapılandırılmadı';
  }
  if (statusBadge) {
    if (RotamCloud.isConfigured) {
      statusBadge.textContent = 'Bağlantı Aktif';
      statusBadge.className = 'px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 font-mono';
    } else {
      statusBadge.textContent = 'Bağlantı Yok';
      statusBadge.className = 'px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-rose-500/20 text-rose-400 border border-rose-500/30 font-mono';
    }
  }
  if (authBadge) {
    authBadge.textContent = RotamCloud.auth ? 'Aktif (Email & Google)' : 'Pasif';
  }
  if (dbBadge) {
    dbBadge.textContent = RotamCloud.db ? 'Aktif (users/{uid}/routes)' : 'Pasif';
  }

  // Load user list
  loadAdminUsersList();
}

async function loadAdminUsersList() {
  if (!RotamCloud.db) return;
  const container = document.getElementById('admin-firebase-users-list');
  const countEl = document.getElementById('admin-firebase-user-count');
  if (!container) return;

  container.innerHTML = '<div class="text-center py-6 text-slate-500 text-xs flex items-center justify-center space-x-2"><i data-lucide="loader-2" class="w-4 h-4 animate-spin text-cyan-400"></i><span>Kullanıcı listesi yükleniyor...</span></div>';
  if (typeof initIcons === 'function') initIcons();

  try {
    const snap = await RotamCloud.db.collection('users').get();
    const users = [];
    snap.forEach(doc => {
      const data = doc.data();
      if (data && (data.email || data.uid)) {
        users.push(data);
      }
    });

    if (countEl) countEl.textContent = users.length;

    if (users.length === 0) {
      container.innerHTML = `
        <div class="text-center py-6 text-slate-500 text-xs border border-dashed border-slate-800 rounded-xl">
          <p class="font-semibold text-slate-400">Henüz kayıtlı bulut sürücüsü bulunamadı.</p>
          <p class="text-[10px] text-slate-600 mt-1">Kullanıcılar ilk giriş yaptıklarında profilleri otomatik olarak burada listelenecektir.</p>
        </div>
      `;
      return;
    }

    // Sort by lastLoginAt or createdAt desc
    users.sort((a, b) => new Date(b.lastLoginAt || b.createdAt || 0) - new Date(a.lastLoginAt || a.createdAt || 0));

    container.innerHTML = users.map(u => {
      const isGoogle = (u.provider || '').includes('google');
      const providerBadge = isGoogle 
        ? '<span class="px-1.5 py-0.5 rounded bg-blue-500/20 text-blue-300 border border-blue-500/30 text-[10px] font-semibold">Google</span>'
        : '<span class="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/30 text-[10px] font-semibold">E-Posta</span>';
      
      const createdStr = u.createdAt ? new Date(u.createdAt).toLocaleDateString('tr-TR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '-';
      const lastLoginStr = u.lastLoginAt ? new Date(u.lastLoginAt).toLocaleDateString('tr-TR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '-';

      return `
        <div class="p-3 rounded-xl bg-slate-950 border border-slate-800 flex items-center justify-between gap-3 hover:border-slate-700 transition-all">
          <div class="flex items-center space-x-3 min-w-0">
            <div class="w-9 h-9 rounded-xl bg-gradient-to-br from-amber-500/20 to-orange-500/20 border border-amber-500/30 flex items-center justify-center text-sm font-bold text-amber-400 shrink-0 overflow-hidden">
              ${u.photoURL ? `<img src="${u.photoURL}" class="w-full h-full object-cover" />` : (u.displayName ? u.displayName.charAt(0).toUpperCase() : '👤')}
            </div>
            <div class="min-w-0">
              <div class="flex items-center space-x-2">
                <h5 class="text-xs font-bold text-white truncate">${u.displayName || 'Sürücü'}</h5>
                ${providerBadge}
              </div>
              <p class="text-[11px] text-slate-400 font-mono truncate">${u.email || 'E-posta yok'}</p>
            </div>
          </div>
          <div class="text-right shrink-0 text-[10px] text-slate-500">
            <div>Son Giriş: <span class="text-slate-300 font-mono">${lastLoginStr}</span></div>
            <div class="mt-0.5 text-slate-600 font-mono">Kayıt: ${createdStr}</div>
          </div>
        </div>
      `;
    }).join('');

    if (typeof initIcons === 'function') initIcons();
  } catch (err) {
    console.warn('Kullanıcı listesi çekilemedi:', err);
    container.innerHTML = `
      <div class="p-3.5 rounded-xl bg-amber-950/30 border border-amber-500/30 text-amber-300 text-xs space-y-1">
        <p class="font-bold flex items-center space-x-1.5">
          <i data-lucide="info" class="w-4 h-4 text-amber-400"></i>
          <span>Kullanıcıları Firebase Konsolundan Görüntüleyin</span>
        </p>
        <p class="text-[11px] text-slate-300 leading-relaxed">
          Kayıt olan tüm kullanıcıları ve şifre sıfırlama işlemlerini doğrudan 
          <a href="https://console.firebase.google.com" target="_blank" class="text-amber-400 underline font-semibold">Firebase Console &gt; Authentication &gt; Users</a> 
          menüsünden tam yetkiyle görüntüleyebilirsiniz.
        </p>
      </div>
    `;
    if (typeof initIcons === 'function') initIcons();
  }
}

function saveAdminFirebaseConfig(e) {
  if (e && e.preventDefault) e.preventDefault();
  const input = document.getElementById('admin-firebase-config-input');
  const raw = input?.value?.trim();
  if (!raw) {
    showToast('Lütfen Firebase yapılandırma nesnesini girin.', 'warning');
    return;
  }
  try {
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch {
      const cleaned = raw.replace(/^(const|var|let)\s+[a-zA-Z0-9_]+\s*=\s*/, '').replace(/;$/, '');
      parsed = Function(`"use strict"; return (${cleaned});`)();
    }
    if (!parsed || !parsed.apiKey || !parsed.projectId) {
      throw new Error('Geçersiz yapılandırma: apiKey ve projectId zorunludur.');
    }
    RotamCloud.saveConfig(parsed);
    showToast('Firebase yapılandırması güncellendi ve başlatıldı! 🎉', 'success');
    populateAdminFirebaseTab();
  } catch (err) {
    showToast('Yapılandırma hatası: ' + err.message, 'error');
  }
}

function resetAdminFirebaseConfig() {
  if (!confirm('Firebase ayarlarını varsayılan (rotam-motor) projesine sıfırlamak istiyor musunuz?')) return;
  localStorage.removeItem('rotam_firebase_config');
  RotamCloud.init();
  showToast('Varsayılan Firebase (rotam-motor) projesine sıfırlandı.', 'info');
  populateAdminFirebaseTab();
}

function testAdminFirebaseConnection() {
  if (!RotamCloud.isConfigured || !RotamCloud.auth) {
    showToast('Firebase henüz başlatılmamış!', 'error');
    return;
  }
  showToast(`Bağlantı başarılı: ${RotamCloud.getConfig()?.projectId} aktif 🚀`, 'success');
}

function copyAdminFirestoreRules() {
  const rules = `rules_version = '2';\nservice cloud.firestore {\n  match /databases/{database}/documents {\n    match /users/{userId} {\n      allow read, write: if request.auth != null;\n      match /routes/{routeId} {\n        allow read, write: if request.auth != null && request.auth.uid == userId;\n      }\n    }\n  }\n}`;
  navigator.clipboard.writeText(rules).then(() => {
    showToast('Firestore güvenlik kuralları panoya kopyalandı! 📋', 'success');
  }).catch(() => {
    showToast('Panoya kopyalanamadı, lütfen manuel kopyalayın.', 'warning');
  });
}

// Global scope bindings
window.openUserAuthModal = openUserAuthModal;
window.closeUserAuthModal = closeUserAuthModal;
window.switchUserAuthTab = switchUserAuthTab;
window.handleUserLoginSubmit = handleUserLoginSubmit;
window.handleUserRegisterSubmit = handleUserRegisterSubmit;
window.handleUserPasswordReset = handleUserPasswordReset;
window.handleFirebaseConfigSave = handleFirebaseConfigSave;
window.populateAdminFirebaseTab = populateAdminFirebaseTab;
window.saveAdminFirebaseConfig = saveAdminFirebaseConfig;
window.resetAdminFirebaseConfig = resetAdminFirebaseConfig;
window.testAdminFirebaseConnection = testAdminFirebaseConnection;
window.copyAdminFirestoreRules = copyAdminFirestoreRules;
window.loadAdminUsersList = loadAdminUsersList;

// Initialize on DOM ready
document.addEventListener('DOMContentLoaded', () => {
  RotamCloud.init();
});
