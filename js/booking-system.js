/**
 * ===================================================================
 * IELTS-Etips - Automated Booking System Engine
 * ===================================================================
 * Versi bersih — semua fungsi di dalam satu IIFE.
 * Menangani: pemilihan program & paket, 4 rekening bank resmi,
 * upload bukti transfer, Live Order Summary, timer inaktivitas 1 jam,
 * simpan ke localStorage, webhook Google Sheets (non-blocking),
 * invoice PDF, dan notifikasi WhatsApp dengan deteksi desktop/mobile.
 */

(function () {
  'use strict';

  // ================================================================
  // KONSTANTA
  // ================================================================
  const DEFAULT_WA_NUMBER  = '6281515528098';
  const INACTIVITY_LIMIT_MS = 60 * 60 * 1000;  // 1 jam
  const WARNING_BEFORE_MS  =  5 * 60 * 1000;   // peringatan 5 menit sebelum reset

  // ================================================================
  // STATE
  // ================================================================
  const bookingState = {
    selectedProgramId : '',
    selectedProgram   : null,
    manualPrice       : 0,
    selectedBank      : null,
    currentBooking    : null,
    draftBookingId    : '',
    isSubmitted       : false
  };

  let lastActivityAt  = Date.now();
  let timerIntervalId = null;

  // ================================================================
  // HELPERS
  // ================================================================

  /** Format angka ke Rupiah */
  const formatRupiah = (n) => 'Rp ' + Number(n || 0).toLocaleString('id-ID');

  /** Parse input harga manual (string berformat Rupiah/angka) menjadi integer >= 0 */
  const parseRupiahNumber = (val) => {
    const digits = String(val || '').replace(/[^0-9]/g, '');
    if (!digits) return 0;
    const num = Number(digits);
    return Number.isFinite(num) && num > 0 ? num : 0;
  };

  /** Format angka ribuan Indonesia untuk nilai input harga (misal 750.000) */
  const formatThousandsId = (n) => (n > 0 ? Number(n).toLocaleString('id-ID') : '');

  /** Salin teks ke clipboard dengan fallback execCommand untuk konteks non-HTTPS */
  const copyTextToClipboard = (text) => {
    if (navigator.clipboard && window.isSecureContext) {
      return navigator.clipboard.writeText(text);
    }
    return new Promise((resolve, reject) => {
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.left = '-9999px';
        document.body.appendChild(ta);
        ta.select();
        const ok = document.execCommand('copy');
        ta.remove();
        if (ok) resolve();
        else reject(new Error('execCommand copy failed'));
      } catch (err) {
        reject(err);
      }
    });
  };

  /** Toast notice */
  const showToast = (msg) => {
    const toast = document.getElementById('toastNotice');
    const msgEl = document.getElementById('toastMessage');
    if (!toast || !msgEl) return;
    msgEl.textContent = msg;
    toast.classList.add('show');
    clearTimeout(toast._hideTimer);
    toast._hideTimer = setTimeout(() => toast.classList.remove('show'), 3500);
  };

  /** Generate Booking ID: ETP-YYYYMMDD-XXXX */
  const generateBookingId = () => {
    const d = new Date();
    const yyyymmdd = `${d.getFullYear()}${String(d.getMonth()+1).padStart(2,'0')}${String(d.getDate()).padStart(2,'0')}`;
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let rand = '';
    for (let i = 0; i < 4; i++) rand += chars[Math.floor(Math.random() * chars.length)];
    return `ETP-${yyyymmdd}-${rand}`;
  };

  /** Escape HTML untuk output ke DOM/invoice */
  const escapeHtml = (s) => String(s || '')
    .replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
    .replace(/"/g,'&quot;').replace(/'/g,'&#39;');

  /** Cek apakah semua field wajib sudah terisi */
  const isFormReady = () => Boolean(
    bookingState.selectedProgram &&
    bookingState.manualPrice > 0 &&
    document.getElementById('studentFullName')?.value.trim() &&
    document.getElementById('studentWhatsapp')?.value.trim() &&
    document.getElementById('studentEmail')?.value.trim() &&
    document.getElementById('studentDomicile')?.value.trim() &&
    document.getElementById('studentGoal')?.value &&
    document.getElementById('studentTargetBand')?.value &&
    document.getElementById('studentMarketingSource')?.value
  );

  // ================================================================
  // WHATSAPP HELPERS
  // ================================================================

  /** Deteksi mobile */
  const isMobileDevice = () =>
    /Android|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent) ||
    (typeof navigator.maxTouchPoints === 'number' && navigator.maxTouchPoints > 1 && window.innerWidth < 1024);

  /**
   * Bangun URL WhatsApp sesuai platform.
   * Desktop  → https://web.whatsapp.com/send?phone=...&text=...
   * Mobile   → https://wa.me/...?text=...
   */
  const buildWhatsAppUrl = (phone, message) => {
    const encoded = encodeURIComponent(message);
    return isMobileDevice()
      ? `https://wa.me/${phone}?text=${encoded}`
      : `https://web.whatsapp.com/send?phone=${phone}&text=${encoded}`;
  };

  /** Konversi nomor internasional 628xxx → lokal 08xxx */
  const intlToLocal = (num) => {
    const d = String(num).replace(/[^0-9]/g, '');
    return d.startsWith('62') ? '0' + d.slice(2) : d;
  };

  /**
   * Template pesan singkat (< ~700 karakter setelah encode).
   * Hanya field krusial agar URL tidak terpotong.
   */
  const buildWhatsAppMessage = (booking) => {
    const waLokal = intlToLocal(booking.whatsapp);
    const tglBooking = booking.createdAtFormatted || new Date().toLocaleDateString('id-ID', {
      year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit'
    });
    const payInfo = `${booking.paymentBank || '-'} — No. Rek. ${booking.paymentAccountNumber || '-'} a.n. ${booking.paymentAccountHolder || 'Maulita Mega K.'} (${booking.paymentStatus || 'Pending'})`;
    return (
      `*KONFIRMASI BOOKING — IELTS-Etips*\n\n` +
      `📋 Booking ID : ${booking.bookingId}\n` +
      `👤 Nama       : ${booking.fullName}\n` +
      `📱 No. Telp   : ${waLokal}\n` +
      `📚 Program    : ${booking.programName}\n` +
      `💰 Harga      : ${booking.priceFormatted}\n` +
      `📅 Tanggal    : ${tglBooking}\n` +
      `🏦 Pembayaran : ${payInfo}\n\n` +
      `Setelah menyelesaikan booking, silakan kirimkan bukti transfer secara manual melalui chat WhatsApp ini agar pembayaran dapat segera diverifikasi oleh admin IELTS-Etips.\n` +
      `Terima kasih! 🙏`
    );
  };

  /**
   * Fallback jika popup WhatsApp diblokir browser atau gagal dibuka.
   * Panel menampilkan nomor admin, tombol salin pesan, & tombol buka WhatsApp Web manual.
   * TIDAK mengirim pesan otomatis.
   */
  const showWaFallback = (displayNumber, rawNumber, message) => {
    const old = document.getElementById('waFallbackPanel');
    if (old) old.remove();

    const fallbackUrl = buildWhatsAppUrl(rawNumber, message);
    const openLabel   = isMobileDevice() ? 'Buka WhatsApp Manual' : 'Buka WhatsApp Web Manual';

    const panel = document.createElement('div');
    panel.id = 'waFallbackPanel';
    panel.setAttribute('role', 'alert');
    panel.innerHTML = `
      <div class="wa-fallback-inner">
        <div class="wa-fallback-header">
          <i class="fa-solid fa-triangle-exclamation"></i>
          WhatsApp tidak berhasil dibuka
        </div>
        <p class="wa-fallback-desc">Browser memblokir popup atau WhatsApp Web gagal dimuat. Buka manual atau salin pesan konfirmasi:</p>
        <div class="wa-fallback-number">
          <i class="fa-brands fa-whatsapp"></i>
          <strong>${escapeHtml(displayNumber)}</strong>
        </div>
        <div class="wa-fallback-actions">
          <button type="button" class="wa-fallback-btn-copy" id="btnWaFallbackCopyMsg">
            <i class="fa-regular fa-copy"></i> Salin Pesan Konfirmasi
          </button>
          <a href="${escapeHtml(fallbackUrl)}"
             target="_blank" rel="noopener noreferrer" class="wa-fallback-btn-open">
            <i class="fa-brands fa-whatsapp"></i> ${openLabel}
          </a>
        </div>
        <button type="button" class="wa-fallback-close" id="btnWaFallbackClose">
          <i class="fa-solid fa-xmark"></i>
        </button>
      </div>
    `;
    document.body.appendChild(panel);

    document.getElementById('btnWaFallbackCopyMsg')?.addEventListener('click', function () {
      copyTextToClipboard(message).then(() => {
        this.innerHTML = '<i class="fa-solid fa-check"></i> Tersalin!';
        setTimeout(() => { this.innerHTML = '<i class="fa-regular fa-copy"></i> Salin Pesan Konfirmasi'; }, 2500);
      }).catch(() => showToast('Tidak bisa menyalin otomatis. Salin pesan secara manual.'));
    });

    document.getElementById('btnWaFallbackClose')?.addEventListener('click', () => panel.remove());
    setTimeout(() => { if (panel.parentNode) panel.remove(); }, 60000);
  };

  // ================================================================
  // PROGRAM SELECT
  // ================================================================

  const initProgramSelect = () => {
    const sel = document.getElementById('bookingProgramSelect');
    const data = window.IELTS_PROGRAMS_DATA || (typeof IELTS_PROGRAMS_DATA !== 'undefined' ? IELTS_PROGRAMS_DATA : null);
    if (!sel || !Array.isArray(data)) return;

    sel.innerHTML = '<option value="">— Pilih program yang ingin diikuti —</option>';

    const categories = {
      'bundling'      : 'Bundling Programs (4 Skills)',
      'partial-skill' : 'Partial Skill Programs',
      'private-class' : 'Private Classes (1-on-1)',
      'unlimited'     : 'Unlimited 1-Year Mastery'
    };

    Object.entries(categories).forEach(([key, label]) => {
      const progs = data.filter(p => p.category === key);
      if (!progs.length) return;
      const og = document.createElement('optgroup');
      og.label = label;
      progs.forEach(prog => {
        const opt = document.createElement('option');
        opt.value       = prog.id;
        opt.textContent = `[${prog.number}] ${prog.name}`;
        og.appendChild(opt);
      });
      sel.appendChild(og);
    });

    sel.addEventListener('change', (e) => {
      bookingState.isSubmitted = false;
      handleProgramSelection(e.target.value);
    });
  };

  const handleProgramSelection = (programId) => {
    bookingState.selectedProgramId = programId;
    const data = window.IELTS_PROGRAMS_DATA || (typeof IELTS_PROGRAMS_DATA !== 'undefined' ? IELTS_PROGRAMS_DATA : []);
    const prog = data.find(p => p.id === programId) || null;
    bookingState.selectedProgram = prog;

    const previewBox  = document.getElementById('programPreviewBox');
    const previewName = document.getElementById('previewProgName');
    const previewDur  = document.getElementById('previewProgDuration');
    const previewTgt  = document.getElementById('previewProgTarget');

    if (!prog) {
      if (previewBox) previewBox.style.display = 'none';
      updateSummary();
      return;
    }

    if (previewBox)  previewBox.style.display = 'block';
    if (previewName) previewName.textContent  = `[${prog.number}] ${prog.name}`;
    if (previewDur)  previewDur.innerHTML     = `<i class="fa-regular fa-clock"></i> ${escapeHtml(prog.duration)}`;
    if (previewTgt)  previewTgt.innerHTML     = `<i class="fa-solid fa-bullseye"></i> ${escapeHtml(prog.targetBandBadge || 'Target Belajar')}`;

    // Catatan: Harga TIDAK diisi otomatis saat program dipilih — tetap menggunakan input manual pengguna.
    updateSummary();
  };

  // ================================================================
  // HARGA MANUAL (FORMAT RUPIAH)
  // ================================================================

  const initManualPriceInput = () => {
    const input = document.getElementById('manualPriceInput');
    if (!input) return;

    input.addEventListener('input', () => {
      const numeric = parseRupiahNumber(input.value);
      bookingState.manualPrice = numeric;
      bookingState.isSubmitted = false;
      input.value = formatThousandsId(numeric);
      resetInactivityTimer();
      updateSummary();
    });
  };

  // ================================================================
  // BANK ACCOUNTS
  // ================================================================

  const initBankAccounts = () => {
    const container = document.getElementById('bankCardsContainer');
    const banks     = window.IELTS_BOOKING_CONFIG?.bankAccounts;
    if (!container || !Array.isArray(banks) || !banks.length) return;

    container.innerHTML = banks.map((bank, idx) => {
      const displayNum = bank.accountNumberDisplay || bank.accountNumber;
      return `
        <div class="bank-card${idx === 0 ? ' selected' : ''}" data-bank-id="${bank.id}">
          <div class="bank-card-info">
            <div class="bank-card-icon">
              <i class="${bank.iconClass || 'fa-solid fa-building-columns'}"></i>
            </div>
            <div>
              <div class="bank-card-name">${escapeHtml(bank.bankName)}</div>
              <div class="bank-card-number">${escapeHtml(displayNum)}</div>
              <div class="bank-card-holder">a.n. ${escapeHtml(bank.accountHolder)}</div>
            </div>
          </div>
          <button type="button" class="bank-copy-btn" data-copy="${escapeHtml(bank.accountNumber)}">
            <i class="fa-regular fa-copy"></i> Salin
          </button>
        </div>`;
    }).join('');

    bookingState.selectedBank = banks[0];

    container.querySelectorAll('.bank-card').forEach(card => {
      card.addEventListener('click', (e) => {
        if (e.target.closest('.bank-copy-btn')) return;
        container.querySelectorAll('.bank-card').forEach(c => c.classList.remove('selected'));
        card.classList.add('selected');
        bookingState.selectedBank = banks.find(b => b.id === card.dataset.bankId) || banks[0];
        resetInactivityTimer();
        updateSummary();
      });
    });

    container.querySelectorAll('.bank-copy-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const num = btn.dataset.copy;
        if (navigator.clipboard) {
          navigator.clipboard.writeText(num).then(() => {
            const orig = btn.innerHTML;
            btn.innerHTML = '<i class="fa-solid fa-check"></i> Tersalin!';
            btn.style.borderColor = 'var(--booking-gold)';
            showToast(`Nomor rekening ${num} disalin.`);
            setTimeout(() => { btn.innerHTML = orig; btn.style.borderColor = ''; }, 2000);
          });
        }
      });
    });
  };

  // ================================================================
  // LIVE ORDER SUMMARY
  // ================================================================

  const updateSummary = () => {
    const empty   = document.getElementById('summaryEmptyState');
    const content = document.getElementById('summaryContent');
    const prog    = bookingState.selectedProgram;
    const bank    = bookingState.selectedBank;

    if (!prog) {
      if (empty)   empty.style.display   = 'block';
      if (content) content.style.display = 'none';
      return;
    }
    if (empty)   empty.style.display   = 'none';
    if (content) content.style.display = 'block';

    const typedName = document.getElementById('studentFullName')?.value.trim() || '';
    const studentRow  = document.getElementById('summaryStudentRow');
    const avatarEl    = document.getElementById('summaryAvatarInitial');
    const nameEl      = document.getElementById('summaryStudentName');
    if (studentRow) {
      studentRow.style.display = typedName ? 'flex' : 'none';
      if (typedName && nameEl)   nameEl.textContent   = typedName;
      if (typedName && avatarEl) avatarEl.textContent = typedName.charAt(0).toUpperCase();
    }

    const set = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };
    set('sumProgName',    prog.name);
    set('sumCategoryName', prog.categoryName || '-');
    set('sumPackageName',  prog.classFormat || 'Sesuai Kesepakatan');
    set('sumDuration',     prog.duration || '-');
    set('sumBankDest',     bank ? `${bank.shortName || bank.bankName} (${bank.accountNumberDisplay || bank.accountNumber})` : 'Transfer Bank');

    const price = formatRupiah(bookingState.manualPrice);
    set('sumPriceValue',  price);
    set('sumTotalAmount', price);

    if (!bookingState.draftBookingId) bookingState.draftBookingId = generateBookingId();
    const idEl = document.getElementById('summaryBookingIdPreview');
    if (idEl) idEl.textContent = (bookingState.isSubmitted && bookingState.currentBooking)
      ? bookingState.currentBooking.bookingId
      : bookingState.draftBookingId;

    const badge = document.getElementById('summaryOrderStatus');
    if (badge) {
      if (bookingState.isSubmitted) {
        badge.textContent = 'Terkirim'; badge.className = 'summary-status-badge submitted';
      } else if (isFormReady()) {
        badge.textContent = 'Siap Dikirim'; badge.className = 'summary-status-badge ready';
      } else {
        badge.textContent = 'Belum Final'; badge.className = 'summary-status-badge not-final';
      }
    }
  };

  // ================================================================
  // LIVE FORM LISTENERS
  // ================================================================

  const initLiveFormListeners = () => {
    const form = document.getElementById('ieltsBookingForm');
    if (!form) return;
    const handler = () => { resetInactivityTimer(); updateSummary(); };
    form.addEventListener('input',  handler);
    form.addEventListener('change', handler);
  };

  // ================================================================
  // INACTIVITY TIMER (1 jam, warning 5 menit sebelumnya)
  // ================================================================

  const resetInactivityTimer = () => {
    lastActivityAt = Date.now();
    const w = document.getElementById('sessionTimerWarning');
    if (w) w.style.display = 'none';
  };

  const resetFormOnly = () => {
    document.getElementById('ieltsBookingForm')?.reset();
    Object.assign(bookingState, {
      selectedProgramId : '',
      selectedProgram   : null,
      manualPrice       : 0,
      draftBookingId    : generateBookingId(),
      isSubmitted       : false
    });
    const previewBox = document.getElementById('programPreviewBox');
    if (previewBox) previewBox.style.display = 'none';
    const w = document.getElementById('sessionTimerWarning');
    if (w) w.style.display = 'none';
    updateSummary();
    showToast('Formulir direset otomatis (1 jam tidak aktif). Riwayat booking tetap aman.');
  };

  const initInactivityTimer = () => {
    document.getElementById('btnExtendSession')?.addEventListener('click', () => {
      resetInactivityTimer();
      showToast('Sesi diperpanjang 1 jam.');
    });
    if (timerIntervalId) clearInterval(timerIntervalId);
    timerIntervalId = setInterval(() => {
      const remaining = INACTIVITY_LIMIT_MS - (Date.now() - lastActivityAt);
      const w = document.getElementById('sessionTimerWarning');
      const c = document.getElementById('timerCountdown');
      if (remaining <= 0) { resetInactivityTimer(); resetFormOnly(); return; }
      if (remaining <= WARNING_BEFORE_MS) {
        if (w) w.style.display = 'flex';
        if (c) { const m = Math.floor(remaining/60000); const s = Math.floor((remaining%60000)/1000); c.textContent = `${m}:${String(s).padStart(2,'0')}`; }
      } else if (w) w.style.display = 'none';
    }, 1000);
  };

  // ================================================================
  // LOCAL DB
  // ================================================================

  const saveBookingToLocalDb = (booking) => {
    try {
      const key = window.IELTS_BOOKING_CONFIG?.storageKeys?.bookings || 'IELTS_ETIPS_BOOKING_RECORDS_V1';
      const safe = { ...booking };
      delete safe.receiptDataUrl;
      const list = JSON.parse(localStorage.getItem(key) || '[]');
      list.unshift(safe);
      localStorage.setItem(key, JSON.stringify(list));
      return true;
    } catch (err) {
      console.warn('Gagal menyimpan ke LocalStorage:', err);
      return false;
    }
  };

  // ================================================================
  // WEBHOOK GOOGLE SHEETS (non-blocking, tidak memblokir booking)
  // ================================================================

  const sendToWebhook = (booking) => {
    const cfg = window.IELTS_BOOKING_CONFIG?.webhook;
    if (!cfg?.url || !cfg.enabled) return;

    const payload = {
      bookingId            : booking.bookingId,
      timestamp            : booking.timestamp,
      fullName             : booking.fullName,
      whatsapp             : booking.whatsapp,
      email                : booking.email,
      age                  : booking.age,
      domicile             : booking.domicile,
      ieltsGoal            : booking.ieltsGoal,
      targetBand           : booking.targetBand,
      skillInterest        : booking.skillInterest,
      programName          : booking.programName,
      packageName          : booking.packageName,
      price                : booking.price,
      paymentBank          : booking.paymentBank,
      marketingSource      : booking.marketingSource,
      hasReceipt           : booking.hasReceipt,
      paymentStatus        : booking.paymentStatus,
      enrollmentStatus     : booking.enrollmentStatus,
      notes                : booking.notes
    };

    fetch(cfg.url, {
      method  : 'POST',
      headers : { 'Content-Type': 'application/json' },
      body    : JSON.stringify(payload),
      mode    : 'no-cors'
    }).catch(err => {
      console.warn('Webhook gagal (data tetap tersimpan di local):', err);
      try {
        const qKey = window.IELTS_BOOKING_CONFIG?.storageKeys?.pendingSyncQueue || 'IELTS_ETIPS_SYNC_QUEUE_V1';
        const queue = JSON.parse(localStorage.getItem(qKey) || '[]');
        queue.push(payload);
        localStorage.setItem(qKey, JSON.stringify(queue));
      } catch (e) { /* abaikan */ }
    });
  };

  // ================================================================
  // FORM SUBMIT
  // ================================================================

  const initBookingForm = () => {
    const form = document.getElementById('ieltsBookingForm');
    if (!form) return;

    form.addEventListener('submit', (e) => {
      e.preventDefault();

      if (!bookingState.selectedProgram) {
        showToast('Mohon pilih Program Persiapan IELTS terlebih dahulu.');
        document.getElementById('bookingProgramSelect')?.focus();
        return;
      }

      const priceInputEl = document.getElementById('manualPriceInput');
      const manualPrice  = parseRupiahNumber(priceInputEl?.value);
      bookingState.manualPrice = manualPrice;
      if (!Number.isFinite(manualPrice) || manualPrice <= 0) {
        showToast('Mohon masukkan Harga Program yang valid (angka lebih besar dari 0).');
        priceInputEl?.focus();
        return;
      }

      const fullName       = document.getElementById('studentFullName')?.value.trim();
      const whatsapp       = document.getElementById('studentWhatsapp')?.value.trim();
      const email          = document.getElementById('studentEmail')?.value.trim();
      const domicile       = document.getElementById('studentDomicile')?.value.trim();
      const ieltsGoal      = document.getElementById('studentGoal')?.value;
      const targetBand     = document.getElementById('studentTargetBand')?.value;
      const marketingSource = document.getElementById('studentMarketingSource')?.value;
      const notes          = document.getElementById('studentNotes')?.value.trim();

      if (!fullName || !whatsapp || !email || !domicile || !ieltsGoal || !targetBand || !marketingSource) {
        showToast('Mohon lengkapi seluruh kolom yang bertanda bintang (*).');
        return;
      }

      const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
      if (!emailRegex.test(email)) {
        showToast('Format alamat email belum valid.');
        document.getElementById('studentEmail')?.focus();
        return;
      }

      let cleanWa = whatsapp.replace(/[^0-9]/g, '');
      if (cleanWa.startsWith('0')) cleanWa = '62' + cleanWa.slice(1);
      if (cleanWa.length < 9) {
        showToast('Nomor WhatsApp tidak valid. Mohon periksa kembali.');
        document.getElementById('studentWhatsapp')?.focus();
        return;
      }

      const submitBtn = document.getElementById('btnSubmitBooking');
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Memproses Pendaftaran...';
      }

      const bookingId = bookingState.draftBookingId || generateBookingId();
      const hasReceipt = false;
      const prog = bookingState.selectedProgram;
      const bank = bookingState.selectedBank || window.IELTS_BOOKING_CONFIG?.bankAccounts?.[0] || {};

      const paymentStatus    = window.IELTS_BOOKING_CONFIG?.paymentStatuses?.PENDING || 'Pending';
      const enrollmentStatus = window.IELTS_BOOKING_CONFIG?.enrollmentStatuses?.NOT_ENROLLED || 'Not Enrolled';

      const booking = {
        bookingId,
        timestamp: new Date().toISOString(),
        createdAtFormatted: new Date().toLocaleDateString('id-ID', { year:'numeric', month:'long', day:'numeric', hour:'2-digit', minute:'2-digit' }),
        fullName, whatsapp: cleanWa, email,
        age: '-', domicile, ieltsGoal, targetBand, skillInterest: '-',
        programId      : prog.id,
        programNumber  : prog.number,
        programName    : prog.name,
        categoryName   : prog.categoryName,
        duration       : prog.duration,
        packageName    : prog.classFormat || 'Sesuai Kesepakatan',
        price          : manualPrice,
        priceFormatted : formatRupiah(manualPrice),
        paymentBank           : bank.bankName,
        paymentAccountNumber  : bank.accountNumberDisplay || bank.accountNumber,
        paymentAccountHolder  : bank.accountHolder,
        marketingSource,
        hasReceipt,
        paymentStatus, enrollmentStatus,
        notes: notes || '-'
      };

      bookingState.currentBooking = booking;
      bookingState.isSubmitted    = true;

      // 1. Simpan ke localStorage — TIDAK boleh gagal karena WhatsApp/webhook
      saveBookingToLocalDb(booking);

      // 2. Kirim ke Google Sheets — non-blocking, tidak mempengaruhi alur booking
      sendToWebhook(booking);

      updateSummary();
      resetInactivityTimer();

      setTimeout(() => {
        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.innerHTML = '<i class="fa-solid fa-paper-plane"></i> Kirim Pendaftaran & Dapatkan Invoice';
        }
        showBookingSuccessModal(booking);
      }, 450);
    });
  };

  // ================================================================
  // SUCCESS MODAL
  // ================================================================

  const showBookingSuccessModal = (booking) => {
    const modal         = document.getElementById('bookingSuccessModal');
    const idEl          = document.getElementById('successBookingId');
    const nameEl        = document.getElementById('successStudentName');
    const progEl        = document.getElementById('successProgName');
    const totalEl       = document.getElementById('successTotalAmount');
    const statusEl      = document.getElementById('successPaymentStatus');
    const btnWa         = document.getElementById('btnSuccessWaAdmin');
    const btnCopyWa     = document.getElementById('btnSuccessCopyWa');
    const btnInvoice    = document.getElementById('btnSuccessInvoice');

    if (idEl)     idEl.textContent    = booking.bookingId;
    if (nameEl)   nameEl.textContent  = booking.fullName;
    if (progEl)   progEl.textContent  = booking.programName;
    if (totalEl)  totalEl.textContent = booking.priceFormatted;

    if (statusEl) {
      statusEl.textContent = booking.paymentStatus;
      statusEl.className   = `status-badge ${booking.paymentStatus === 'Waiting Verification' ? 'waiting' : 'pending'}`;
    }

    const adminWa      = window.IELTS_BOOKING_CONFIG?.admin?.whatsappNumber || DEFAULT_WA_NUMBER;
    const adminDisplay = window.IELTS_BOOKING_CONFIG?.admin?.whatsappDisplay || '+62 815-1552-8098';
    const message      = buildWhatsAppMessage(booking);
    const waUrl        = buildWhatsAppUrl(adminWa, message);

    if (btnWa) {
      btnWa.href = waUrl;
      btnWa.innerHTML = isMobileDevice()
        ? '<i class="fa-brands fa-whatsapp fa-lg"></i> Kirim Bukti Transfer ke WhatsApp Admin'
        : '<i class="fa-brands fa-whatsapp fa-lg"></i> Buka WhatsApp Web Admin';

      // Klik langsung pengguna → coba window.open; fallback jika diblokir
      btnWa.onclick = (e) => {
        e.preventDefault();
        const opened = window.open(waUrl, '_blank', 'noopener,noreferrer');
        if (!opened || opened.closed || typeof opened.closed === 'undefined') {
          showWaFallback(adminDisplay, adminWa, message);
        }
      };
    }

    if (btnCopyWa) {
      btnCopyWa.innerHTML = '<i class="fa-regular fa-copy"></i> Salin Pesan Konfirmasi WhatsApp';
      btnCopyWa.onclick = () => {
        copyTextToClipboard(message).then(() => {
          btnCopyWa.innerHTML = '<i class="fa-solid fa-check"></i> Pesan WhatsApp Tersalin!';
          showToast('Pesan konfirmasi WhatsApp berhasil disalin.');
          setTimeout(() => {
            btnCopyWa.innerHTML = '<i class="fa-regular fa-copy"></i> Salin Pesan Konfirmasi WhatsApp';
          }, 2500);
        }).catch(() => {
          showWaFallback(adminDisplay, adminWa, message);
        });
      };
    }

    if (btnInvoice) {
      btnInvoice.onclick = (e) => { e.preventDefault(); downloadInvoicePdf(booking); };
    }

    if (modal) {
      modal.classList.add('active');
      document.body.style.overflow = 'hidden';
    }
  };

  const initSuccessModalClose = () => {
    const modal = document.getElementById('bookingSuccessModal');
    if (!modal) return;
    const close = () => { modal.classList.remove('active'); document.body.style.overflow = ''; };
    modal.querySelectorAll('.modal-close-btn').forEach(btn => btn.addEventListener('click', close));
    modal.addEventListener('click', (e) => { if (e.target === modal) close(); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && modal.classList.contains('active')) close(); });
  };

  // ================================================================
  // INVOICE PDF
  // ================================================================

  const downloadInvoicePdf = (booking) => {
    const win = window.open('', '_blank', 'width=900,height=1000');
    if (!win) { showToast('Pop-up terblokir. Izinkan pop-up untuk melihat invoice.'); return; }

    const adminDisplay = window.IELTS_BOOKING_CONFIG?.admin?.whatsappDisplay || '+62 815-1552-8098';
    const adminEmail   = window.IELTS_BOOKING_CONFIG?.admin?.email           || 'admin@ielts-etips.com';

    win.document.open();
    win.document.write(`<!DOCTYPE html>
<html lang="id">
<head>
<meta charset="UTF-8">
<title>Invoice Resmi - ${escapeHtml(booking.bookingId)}</title>
<link href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap" rel="stylesheet">
<style>
*{box-sizing:border-box;margin:0;padding:0}
body{font-family:'Plus Jakarta Sans',sans-serif;background:#F8FAFC;color:#0F172A;padding:40px 20px}
.box{max-width:800px;margin:0 auto;background:#fff;border:1px solid #E2E8F0;border-radius:12px;box-shadow:0 4px 20px rgba(0,0,0,.06);padding:40px}
.hdr{display:flex;justify-content:space-between;align-items:flex-start;padding-bottom:24px;border-bottom:2px solid #0F172A}
.brand h1{font-size:24px;font-weight:800;color:#0F172A}
.brand p{font-size:13px;color:#64748B;margin-top:4px}
.meta{text-align:right}
.badge{display:inline-block;background:#FEF3C7;color:#92400E;font-size:12px;font-weight:700;padding:4px 10px;border-radius:6px;margin-bottom:8px;text-transform:uppercase}
.inv-num{font-size:18px;font-weight:800;font-family:monospace}
.inv-date{font-size:13px;color:#64748B;margin-top:4px}
.parties{display:grid;grid-template-columns:1fr 1fr;gap:24px;margin:32px 0;padding:20px;background:#F1F5F9;border-radius:8px}
.party h3{font-size:12px;text-transform:uppercase;letter-spacing:.5px;color:#64748B;margin-bottom:8px}
.party p{font-size:14px;line-height:1.55;color:#1E293B}
.party strong{color:#0F172A}
table{width:100%;border-collapse:collapse;margin:24px 0}
th{background:#0F172A;color:#fff;font-size:12px;text-transform:uppercase;letter-spacing:.5px;text-align:left;padding:12px 16px}
td{padding:16px;border-bottom:1px solid #E2E8F0;font-size:14px}
.amt{text-align:right}
.tot-wrap{display:flex;justify-content:flex-end;margin-top:16px}
.tot-tbl{width:320px}
.tot-tbl td{padding:8px 12px;border:none}
.tot-tbl tr.grand td{font-size:18px;font-weight:800;border-top:2px solid #0F172A;padding-top:12px}
.inst{margin-top:32px;padding:20px;border-left:4px solid #F59E0B;background:#FFFBEB;border-radius:0 8px 8px 0}
.inst h4{font-size:14px;font-weight:700;color:#92400E;margin-bottom:6px}
.inst p{font-size:13px;color:#78350F;line-height:1.5}
.foot{margin-top:40px;text-align:center;font-size:12px;color:#94A3B8;border-top:1px solid #E2E8F0;padding-top:20px}
.btn-print{display:inline-block;background:#0F172A;color:#fff;padding:10px 20px;font-size:14px;font-weight:600;border-radius:6px;cursor:pointer;border:none;margin-bottom:20px}
@media print{body{padding:0;background:#fff}.box{border:none;box-shadow:none;padding:0;max-width:100%}.btn-print{display:none}}
</style>
</head>
<body>
<div style="max-width:800px;margin:0 auto;text-align:right">
  <button class="btn-print" onclick="window.print()">Cetak / Simpan sebagai PDF</button>
</div>
<div class="box">
  <div class="hdr">
    <div class="brand">
      <h1>IELTS-ETIPS</h1>
      <p>English Tips Educational Platform &amp; Preparation Academy</p>
      <p>WhatsApp: ${escapeHtml(adminDisplay)} | Email: ${escapeHtml(adminEmail)}</p>
    </div>
    <div class="meta">
      <span class="badge">${escapeHtml(booking.paymentStatus)}</span>
      <div class="inv-num">${escapeHtml(booking.bookingId)}</div>
      <div class="inv-date">Tanggal: ${escapeHtml(booking.createdAtFormatted)}</div>
    </div>
  </div>
  <div class="parties">
    <div class="party">
      <h3>Diterbitkan Untuk:</h3>
      <p><strong>${escapeHtml(booking.fullName)}</strong></p>
      <p>WhatsApp: ${escapeHtml(intlToLocal(booking.whatsapp))}</p>
      <p>Email: ${escapeHtml(booking.email)}</p>
      <p>Domisili: ${escapeHtml(booking.domicile)}</p>
      <p>Target Band: <strong>Band ${escapeHtml(booking.targetBand)}</strong> | ${escapeHtml(booking.ieltsGoal)}</p>
    </div>
    <div class="party">
      <h3>Informasi Pembayaran:</h3>
      <p>Metode: <strong>Transfer Manual Bank</strong></p>
      <p>Bank Tujuan: <strong>${escapeHtml(booking.paymentBank)}</strong></p>
      <p>No. Rekening: <strong>${escapeHtml(booking.paymentAccountNumber)}</strong></p>
      <p>Atas Nama: <strong>${escapeHtml(booking.paymentAccountHolder)}</strong></p>
      <p>Status Bukti: <strong>${booking.hasReceipt ? 'Sudah Diunggah' : 'Menunggu Bukti Transfer'}</strong></p>
    </div>
  </div>
  <table>
    <thead>
      <tr><th>Deskripsi Program</th><th>Kategori &amp; Durasi</th><th>Paket / Format</th><th class="amt">Harga</th></tr>
    </thead>
    <tbody>
      <tr>
        <td><strong>${escapeHtml(booking.programName)}</strong><br><span style="font-size:12px;color:#64748B">Sumber Info: ${escapeHtml(booking.marketingSource)}</span></td>
        <td>${escapeHtml(booking.categoryName)} (${escapeHtml(booking.duration)})</td>
        <td>${escapeHtml(booking.packageName)}</td>
        <td class="amt"><strong>${escapeHtml(booking.priceFormatted)}</strong></td>
      </tr>
    </tbody>
  </table>
  <div class="tot-wrap">
    <table class="tot-tbl">
      <tr><td>Subtotal</td><td class="amt">${escapeHtml(booking.priceFormatted)}</td></tr>
      <tr><td>Biaya Registrasi Platform</td><td class="amt" style="color:#10B981">GRATIS</td></tr>
      <tr class="grand"><td>Total Tagihan</td><td class="amt">${escapeHtml(booking.priceFormatted)}</td></tr>
    </table>
  </div>
  <div class="inst">
    <h4>Petunjuk Verifikasi &amp; Aktivasi Kelas:</h4>
    <p>1. Simpan invoice ini sebagai bukti registrasi resmi Anda.</p>
    <p>2. Kirim konfirmasi &amp; bukti transfer ke Admin WhatsApp: <strong>${escapeHtml(adminDisplay)}</strong>.</p>
    <p>3. Pembayaran yang sudah dilakukan tidak dapat direfund, namun jadwal belajar dapat diajukan penyesuaian.</p>
    <p>4. Tim IELTS-Etips akan memverifikasi dalam 1×24 jam dan mengundang Anda ke grup kelas resmi.</p>
  </div>
  <div class="foot">
    <p>Dokumen ini adalah tanda tagihan &amp; pemesanan resmi yang dihasilkan otomatis oleh sistem IELTS-Etips.</p>
    <p>&copy; ${new Date().getFullYear()} IELTS-Etips (English Tips). All Rights Reserved.</p>
  </div>
</div>
</body>
</html>`);
    win.document.close();
  };

  // ================================================================
  // DATA-BOOK-PROGRAM CLICK (dari halaman lain / kartu program)
  // ================================================================

  const listenProgramBookingClicks = () => {
    document.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-book-program]');
      if (!btn) return;
      const progId = btn.getAttribute('data-book-program');
      if (!progId) return;
      const sel = document.getElementById('bookingProgramSelect');
      if (sel) { sel.value = progId; handleProgramSelection(progId); }
      const section = document.getElementById('booking') || document.getElementById('bookingSection');
      if (section) section.scrollIntoView({ behavior: 'smooth' });
    });
  };

  // ================================================================
  // BOOTSTRAP
  // ================================================================

  const bootstrap = () => {
    bookingState.draftBookingId = generateBookingId();
    initProgramSelect();
    initManualPriceInput();
    initBankAccounts();
    initBookingForm();
    initLiveFormListeners();
    initSuccessModalClose();
    initInactivityTimer();
    listenProgramBookingClicks();

    // URL param: booking.html?program=01-starter-bundling
    const prog = new URLSearchParams(window.location.search).get('program');
    if (prog) {
      const sel = document.getElementById('bookingProgramSelect');
      if (sel) { sel.value = prog; handleProgramSelection(prog); }
    } else {
      updateSummary();
    }
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bootstrap);
  } else {
    bootstrap();
  }

  // Global API
  window.IeltsBookingEngine = {
    getState       : () => bookingState,
    selectProgram  : handleProgramSelection,
    downloadInvoice: downloadInvoicePdf,
    generateBookingId,
    resetForm      : resetFormOnly
  };

})();
