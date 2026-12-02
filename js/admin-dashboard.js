/**
 * ===================================================================
 * IELTS-Etips - Admin Business Analytics Dashboard Engine
 * ===================================================================
 * - Autentikasi divalidasi oleh backend Google Apps Script (tanpa secret di frontend).
 * - Data diambil 100% dari Google Sheets aktual (tanpa dummy data).
 * - Jika sesi belum valid atau autentikasi belum dikonfigurasi, dashboard tetap terkunci.
 */

(function () {
  'use strict';

  const SESSION_KEY = window.IELTS_BOOKING_CONFIG?.storageKeys?.adminAuthToken || 'IELTS_ETIPS_ADMIN_SESSION_TOKEN_V1';
  const SEASONAL_CFG_KEY = 'IELTS_ETIPS_SEASONAL_THRESHOLDS_V1';

  let cachedBookings = [];
  let cachedSheetMeta = { sheetName: '-', totalRows: 0, fetchedAt: '' };

  const escapeHtml = (s) => String(s ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

  const formatRupiah = (n) => 'Rp ' + Math.round(Number(n || 0)).toLocaleString('id-ID');

  const getApiUrl = () => window.IELTS_BOOKING_CONFIG?.webhook?.url || '';

  const getStoredSession = () => {
    try {
      const raw = sessionStorage.getItem(SESSION_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed?.token || !parsed?.expiresAt || Number(parsed.expiresAt) <= Date.now()) {
        sessionStorage.removeItem(SESSION_KEY);
        return null;
      }
      return parsed;
    } catch (e) {
      return null;
    }
  };

  const saveSession = (sessionObj) => {
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(sessionObj));
  };

  const clearSession = () => {
    sessionStorage.removeItem(SESSION_KEY);
  };

  /** Panggil Google Apps Script via POST text/plain agar CORS-safe tanpa preflight */
  const callBackend = async (payload) => {
    const url = getApiUrl();
    if (!url) {
      throw new Error('URL Google Apps Script belum dikonfigurasi di booking-config.js.');
    }
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload)
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} dari server backend.`);
    }
    return res.json();
  };

  /* ==================== UI STATE: LOCKED vs UNLOCKED ==================== */

  const showAuthGate = (errorMsg = '') => {
    const gate = document.getElementById('adminAuthGate');
    const app  = document.getElementById('adminDashboardApp');
    const nav  = document.getElementById('adminNavActions');
    const alertBox = document.getElementById('adminAuthAlert');

    if (gate) gate.style.display = 'flex';
    if (app)  app.style.display  = 'none';
    if (nav)  nav.style.display  = 'none';

    if (alertBox) {
      if (errorMsg) {
        alertBox.textContent = errorMsg;
        alertBox.style.display = 'block';
      } else {
        alertBox.style.display = 'none';
      }
    }
  };

  const showDashboard = (username) => {
    const gate = document.getElementById('adminAuthGate');
    const app  = document.getElementById('adminDashboardApp');
    const nav  = document.getElementById('adminNavActions');
    const userLabel = document.getElementById('adminUserLabel');

    if (gate) gate.style.display = 'none';
    if (app)  app.style.display  = 'block';
    if (nav)  nav.style.display  = 'flex';
    if (userLabel && username) {
      userLabel.innerHTML = `<i class="fa-solid fa-user-shield"></i> ${escapeHtml(username)}`;
    }
  };

  /* ==================== NORMALISASI KOLOM AKTUAL ==================== */

  const pickField = (row, candidates) => {
    const keys = Object.keys(row || {});
    for (const cand of candidates) {
      const exact = keys.find(k => k.toLowerCase().trim() === cand.toLowerCase());
      if (exact !== undefined && row[exact] !== '' && row[exact] !== null && row[exact] !== undefined) {
        return row[exact];
      }
    }
    for (const cand of candidates) {
      const partial = keys.find(k => k.toLowerCase().includes(cand.toLowerCase()));
      if (partial !== undefined && row[partial] !== '' && row[partial] !== null && row[partial] !== undefined) {
        return row[partial];
      }
    }
    return '';
  };

  const parsePrice = (val) => {
    if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
    const digits = String(val || '').replace(/[^0-9]/g, '');
    return Number(digits) || 0;
  };

  const isPaidStatus = (statusStr) => {
    const s = String(statusStr || '').toLowerCase().trim();
    return s === 'paid' || s === 'terverifikasi' || s === 'verified' || s === 'lunas';
  };

  const normalizeRow = (raw) => {
    const timestampRaw = pickField(raw, ['timestamp', 'tanggal', 'created', 'date']);
    const parsedDate = timestampRaw ? new Date(timestampRaw) : null;
    const validDate = parsedDate && !isNaN(parsedDate.getTime()) ? parsedDate : null;
    const monthKey = validDate
      ? `${validDate.getFullYear()}-${String(validDate.getMonth() + 1).padStart(2, '0')}`
      : 'Tidak Diketahui';

    const status = String(pickField(raw, ['status pembayaran', 'payment status', 'paymentStatus', 'status']) || 'Pending').trim();

    return {
      bookingId       : String(pickField(raw, ['booking id', 'bookingId', 'id']) || '-').trim(),
      date            : validDate,
      monthKey,
      fullName        : String(pickField(raw, ['nama lengkap', 'fullName', 'nama', 'name']) || '-').trim(),
      age             : String(pickField(raw, ['usia', 'age']) || '').trim(),
      targetBand      : String(pickField(raw, ['target band', 'targetBand', 'band']) || '').trim(),
      skillInterest   : String(pickField(raw, ['minat skill', 'skillInterest', 'skill']) || '').trim(),
      programName     : String(pickField(raw, ['program', 'programName']) || 'Tidak Tercatat').trim(),
      price           : parsePrice(pickField(raw, ['total bayar', 'harga', 'price', 'nominal', 'total'])),
      marketingSource : String(pickField(raw, ['sumber informasi', 'marketingSource', 'sumber', 'source']) || 'Lainnya').trim(),
      paymentStatus   : status,
      isPaid          : isPaidStatus(status)
    };
  };

  /* ==================== RENDER MODULES ==================== */

  const renderOverview = (rows) => {
    const totalRegistrants = rows.length;
    const paidRows = rows.filter(r => r.isPaid);
    const totalPaid = paidRows.length;
    const totalRevenue = paidRows.reduce((sum, r) => sum + r.price, 0);
    const avgRevenue = totalPaid > 0 ? totalRevenue / totalPaid : 0;

    const progCounts = {};
    rows.forEach(r => {
      progCounts[r.programName] = (progCounts[r.programName] || 0) + 1;
    });
    const sortedProgs = Object.entries(progCounts).sort((a, b) => b[1] - a[1]);
    const topProg = sortedProgs[0];

    document.getElementById('kpiTotalRegistrants').textContent = totalRegistrants.toLocaleString('id-ID');
    document.getElementById('kpiTotalPaid').textContent = totalPaid.toLocaleString('id-ID');
    document.getElementById('kpiTotalRevenue').textContent = formatRupiah(totalRevenue);
    document.getElementById('kpiAvgRevenue').textContent = formatRupiah(avgRevenue);
    document.getElementById('kpiTopProgram').textContent = topProg ? topProg[0] : 'Belum ada data';
    document.getElementById('kpiTopProgramSub').textContent = topProg
      ? `${topProg[1]} pendaftar (${((topProg[1] / Math.max(totalRegistrants, 1)) * 100).toFixed(1)}%)`
      : 'Menunggu data masuk';
  };

  const getMonthlyStats = (rows) => {
    const map = {};
    rows.forEach(r => {
      if (r.monthKey === 'Tidak Diketahui') return;
      if (!map[r.monthKey]) {
        map[r.monthKey] = { monthKey: r.monthKey, registrants: 0, paidCount: 0, revenue: 0 };
      }
      map[r.monthKey].registrants += 1;
      if (r.isPaid) {
        map[r.monthKey].paidCount += 1;
        map[r.monthKey].revenue += r.price;
      }
    });
    return Object.values(map).sort((a, b) => a.monthKey.localeCompare(b.monthKey));
  };

  const renderRevenueAnalytics = (monthly) => {
    const chartEl = document.getElementById('monthlyRevenueChart');
    const trendEl = document.getElementById('revenueTrendSummary');
    const tbody   = document.querySelector('#monthlyRevenueTable tbody');

    if (!monthly.length) {
      chartEl.innerHTML = '<div class="empty-metric-box">Belum ada data pendapatan bulanan berstatus Paid / terverifikasi.</div>';
      trendEl.innerHTML = '<span>Tren pertumbuhan belum tersedia (belum ada data bulanan).</span>';
      tbody.innerHTML = '<tr><td colspan="4" style="text-align:center;color:#94A3B8;">Belum ada data bulanan.</td></tr>';
      return;
    }

    const maxRev = Math.max(...monthly.map(m => m.revenue), 1);
    chartEl.innerHTML = `
      <div class="bar-chart-wrap">
        ${monthly.map(m => {
          const pct = Math.max((m.revenue / maxRev) * 100, m.revenue > 0 ? 6 : 2);
          return `
            <div class="bar-col" title="${escapeHtml(m.monthKey)}: ${escapeHtml(formatRupiah(m.revenue))}">
              <div class="bar-val-top">${escapeHtml(formatRupiah(m.revenue))}</div>
              <div class="bar-fill" style="height:${pct.toFixed(1)}%"></div>
              <div class="bar-label">${escapeHtml(m.monthKey)}</div>
            </div>
          `;
        }).join('')}
      </div>
    `;

    // Tren pertumbuhan (bulan terakhir vs sebelumnya)
    if (monthly.length >= 2) {
      const prev = monthly[monthly.length - 2];
      const curr = monthly[monthly.length - 1];
      let pctText = '0.0%';
      let pillClass = 'flat';
      let icon = 'fa-minus';
      if (prev.revenue > 0) {
        const diffPct = ((curr.revenue - prev.revenue) / prev.revenue) * 100;
        pctText = `${diffPct >= 0 ? '+' : ''}${diffPct.toFixed(1)}%`;
        pillClass = diffPct > 0 ? 'up' : (diffPct < 0 ? 'down' : 'flat');
        icon = diffPct > 0 ? 'fa-arrow-trend-up' : (diffPct < 0 ? 'fa-arrow-trend-down' : 'fa-minus');
      } else if (curr.revenue > 0) {
        pctText = '+100%';
        pillClass = 'up';
        icon = 'fa-arrow-trend-up';
      }
      trendEl.innerHTML = `
        <span>Perbandingan <strong>${escapeHtml(curr.monthKey)}</strong> vs <strong>${escapeHtml(prev.monthKey)}</strong></span>
        <span class="trend-pill ${pillClass}"><i class="fa-solid ${icon}"></i> ${pctText} MoM</span>
      `;
    } else {
      trendEl.innerHTML = `
        <span>Data tersedia untuk <strong>${escapeHtml(monthly[0].monthKey)}</strong></span>
        <span class="trend-pill flat">Butuh ≥ 2 bulan untuk tren MoM</span>
      `;
    }

    tbody.innerHTML = monthly.map((m, idx) => {
      let momHtml = '<span style="color:#94A3B8;">—</span>';
      if (idx > 0) {
        const prevRev = monthly[idx - 1].revenue;
        if (prevRev > 0) {
          const diff = ((m.revenue - prevRev) / prevRev) * 100;
          const color = diff > 0 ? '#34D399' : (diff < 0 ? '#F87171' : '#CBD5E1');
          momHtml = `<span style="color:${color};font-weight:700;">${diff >= 0 ? '+' : ''}${diff.toFixed(1)}%</span>`;
        } else if (m.revenue > 0) {
          momHtml = '<span style="color:#34D399;font-weight:700;">+100%</span>';
        }
      }
      return `
        <tr>
          <td><strong>${escapeHtml(m.monthKey)}</strong></td>
          <td>${m.paidCount}</td>
          <td style="color:#FBBF24;font-weight:700;">${escapeHtml(formatRupiah(m.revenue))}</td>
          <td>${momHtml}</td>
        </tr>
      `;
    }).join('');
  };

  const renderProgramAnalytics = (rows) => {
    const tbody = document.querySelector('#programAnalyticsTable tbody');
    const noteEl = document.getElementById('programAnalyticsHighlight');

    if (!rows.length) {
      noteEl.textContent = 'Belum ada data pendaftar.';
      tbody.innerHTML = '<tr><td colspan="6" style="text-align:center;color:#94A3B8;">Belum ada data program.</td></tr>';
      return;
    }

    const map = {};
    rows.forEach(r => {
      if (!map[r.programName]) {
        map[r.programName] = { name: r.programName, count: 0, paidCount: 0, revenue: 0 };
      }
      map[r.programName].count += 1;
      if (r.isPaid) {
        map[r.programName].paidCount += 1;
        map[r.programName].revenue += r.price;
      }
    });

    const list = Object.values(map).sort((a, b) => b.count - a.count);
    const total = rows.length;
    const top = list[0];
    noteEl.textContent = `Pendaftar terbanyak: ${top.name} (${top.count} pendaftar)`;

    tbody.innerHTML = list.map((p, idx) => {
      const pct = (p.count / total) * 100;
      const badge = idx === 0 ? '<span class="badge-top-prog">Terbanyak</span>' : '';
      return `
        <tr>
          <td><strong>${escapeHtml(p.name)}</strong>${badge}</td>
          <td>${p.count}</td>
          <td>${pct.toFixed(1)}%</td>
          <td>${p.paidCount}</td>
          <td style="color:#FBBF24;font-weight:700;">${escapeHtml(formatRupiah(p.revenue))}</td>
          <td>
            <div class="progress-track"><div class="progress-fill" style="width:${pct.toFixed(1)}%"></div></div>
          </td>
        </tr>
      `;
    }).join('');
  };

  const renderDistributionList = (containerId, countsObj, total, emptyMessage) => {
    const container = document.getElementById(containerId);
    const entries = Object.entries(countsObj).sort((a, b) => b[1] - a[1]);
    if (!entries.length) {
      container.innerHTML = `<div class="empty-metric-box">${escapeHtml(emptyMessage)}</div>`;
      return;
    }
    container.innerHTML = `<div class="dist-list">` + entries.map(([label, count]) => {
      const pct = (count / Math.max(total, 1)) * 100;
      return `
        <div>
          <div class="dist-item-head">
            <span>${escapeHtml(label)}</span>
            <strong>${count} (${pct.toFixed(1)}%)</strong>
          </div>
          <div class="progress-track"><div class="progress-fill" style="width:${pct.toFixed(1)}%"></div></div>
        </div>
      `;
    }).join('') + `</div>`;
  };

  const renderStudentAnalytics = (rows) => {
    // 1. Usia
    const ageBuckets = {};
    let validAgeCount = 0;
    rows.forEach(r => {
      const n = parseInt(r.age, 10);
      if (!isNaN(n) && n > 5 && n < 100) {
        validAgeCount++;
        let bucket = '36+ tahun';
        if (n < 18) bucket = '< 18 tahun';
        else if (n <= 24) bucket = '18 – 24 tahun';
        else if (n <= 30) bucket = '25 – 30 tahun';
        else if (n <= 35) bucket = '31 – 35 tahun';
        ageBuckets[bucket] = (ageBuckets[bucket] || 0) + 1;
      }
    });
    renderDistributionList(
      'ageDistributionContainer',
      ageBuckets,
      validAgeCount,
      'Belum tersedia — data usia belum dikumpulkan pada formulir booking atau kolom Usia di Google Sheets masih kosong.'
    );

    // 2. Target Band
    const bandCounts = {};
    let validBandCount = 0;
    rows.forEach(r => {
      if (r.targetBand && r.targetBand !== '-') {
        validBandCount++;
        bandCounts[r.targetBand] = (bandCounts[r.targetBand] || 0) + 1;
      }
    });
    renderDistributionList(
      'targetBandContainer',
      bandCounts,
      validBandCount,
      'Belum ada data Target Band IELTS di database.'
    );

    // 3. Minat Skill (All Skills, Listening & Reading, Writing & Speaking, dll.)
    const skillCounts = {};
    let validSkillCount = 0;
    rows.forEach(r => {
      if (r.skillInterest && r.skillInterest !== '-') {
        validSkillCount++;
        skillCounts[r.skillInterest] = (skillCounts[r.skillInterest] || 0) + 1;
      }
    });
    renderDistributionList(
      'skillInterestContainer',
      skillCounts,
      validSkillCount,
      'Belum tersedia — kolom Minat Skill di Google Sheets belum terisi.'
    );
  };

  const normalizeMarketingChannel = (raw) => {
    const s = String(raw || '').trim();
    if (!s || s === '-') return 'Lainnya';
    const low = s.toLowerCase();
    if (low.includes('referral') || low.includes('teman')) return 'Referral';
    if (low.includes('rekomendasi')) return 'Rekomendasi';
    if (low.includes('instagram')) return 'Instagram';
    if (low.includes('tiktok')) return 'TikTok';
    if (low.includes('facebook')) return 'Facebook';
    if (low.includes('website') || low.includes('google')) return 'Website / Search';
    return s;
  };

  const renderMarketingAnalytics = (rows) => {
    const tbody = document.querySelector('#marketingAnalyticsTable tbody');
    const banner = document.getElementById('marketingTopBanner');
    if (!rows.length) {
      banner.textContent = 'Belum ada data sumber pendaftaran.';
      tbody.innerHTML = '<tr><td colspan="5" style="text-align:center;color:#94A3B8;">Belum ada data.</td></tr>';
      return;
    }

    const map = {};
    rows.forEach(r => {
      const ch = normalizeMarketingChannel(r.marketingSource);
      if (!map[ch]) map[ch] = { channel: ch, count: 0, paidCount: 0 };
      map[ch].count += 1;
      if (r.isPaid) map[ch].paidCount += 1;
    });

    const list = Object.values(map).sort((a, b) => b.count - a.count);
    const total = rows.length;
    const best = list[0];
    const bestConv = best.count > 0 ? ((best.paidCount / best.count) * 100).toFixed(1) : '0.0';
    banner.innerHTML = `<i class="fa-solid fa-trophy"></i> Sumber pendaftaran paling efektif: <strong>${escapeHtml(best.channel)}</strong> — ${best.count} pendaftar (${((best.count / total) * 100).toFixed(1)}%), konversi Paid ${bestConv}%.`;

    tbody.innerHTML = list.map(item => {
      const contrib = (item.count / total) * 100;
      const conv = item.count > 0 ? (item.paidCount / item.count) * 100 : 0;
      return `
        <tr>
          <td><strong>${escapeHtml(item.channel)}</strong></td>
          <td>${item.count}</td>
          <td>${contrib.toFixed(1)}%</td>
          <td>${item.paidCount}</td>
          <td>${conv.toFixed(1)}% Paid</td>
        </tr>
      `;
    }).join('');
  };

  const getSeasonalThresholds = () => {
    try {
      const saved = JSON.parse(localStorage.getItem(SEASONAL_CFG_KEY) || 'null');
      if (saved && saved.low > 0 && saved.high > saved.low) return saved;
    } catch (e) { /* ignore */ }
    return { low: 80, high: 120 };
  };

  const renderSeasonalAnalytics = (monthly) => {
    const container = document.getElementById('seasonalContent');
    const cfg = getSeasonalThresholds();

    if (monthly.length < 2) {
      container.innerHTML = `<div class="empty-metric-box">Data aktual baru tersedia untuk ${monthly.length} bulan. Klasifikasi Low / Normal / High Season membutuhkan minimal 2 bulan data aktual agar perbandingan tidak menggunakan data simulasi.</div>`;
      return;
    }

    const avgReg = monthly.reduce((s, m) => s + m.registrants, 0) / monthly.length;
    const avgRev = monthly.reduce((s, m) => s + m.revenue, 0) / monthly.length;

    container.innerHTML = `
      <div class="admin-table-wrap">
        <table class="admin-table">
          <thead>
            <tr>
              <th>Bulan</th>
              <th>Pendaftar</th>
              <th>Revenue (Paid)</th>
              <th>Indeks Performa</th>
              <th>Klasifikasi Musim</th>
            </tr>
          </thead>
          <tbody>
            ${monthly.map(m => {
              const regRatio = avgReg > 0 ? (m.registrants / avgReg) * 100 : 100;
              const revRatio = avgRev > 0 ? (m.revenue / avgRev) * 100 : regRatio;
              const scoreIdx = (regRatio + revRatio) / 2;

              let label = 'NORMAL SEASON';
              let cls = 'normal';
              if (scoreIdx < cfg.low) { label = 'LOW SEASON'; cls = 'low'; }
              else if (scoreIdx > cfg.high) { label = 'HIGH SEASON'; cls = 'high'; }

              return `
                <tr>
                  <td><strong>${escapeHtml(m.monthKey)}</strong></td>
                  <td>${m.registrants}</td>
                  <td style="color:#FBBF24;font-weight:700;">${escapeHtml(formatRupiah(m.revenue))}</td>
                  <td>${scoreIdx.toFixed(1)}% dari rata-rata</td>
                  <td><span class="season-badge ${cls}">${label}</span></td>
                </tr>
              `;
            }).join('')}
          </tbody>
        </table>
      </div>
    `;
  };

  const renderAllModules = () => {
    const monthly = getMonthlyStats(cachedBookings);
    renderOverview(cachedBookings);
    renderRevenueAnalytics(monthly);
    renderProgramAnalytics(cachedBookings);
    renderStudentAnalytics(cachedBookings);
    renderMarketingAnalytics(cachedBookings);
    renderSeasonalAnalytics(monthly);

    const metaEl = document.getElementById('adminDataMeta');
    if (metaEl) {
      const timeText = cachedSheetMeta.fetchedAt
        ? new Date(cachedSheetMeta.fetchedAt).toLocaleString('id-ID')
        : '-';
      metaEl.textContent = `Sheet: ${cachedSheetMeta.sheetName} • Total baris aktual: ${cachedSheetMeta.totalRows} • Diperbarui: ${timeText}`;
    }
  };

  /* ==================== LOAD DATA & AUTH FLOW ==================== */

  const loadDashboardData = async (session) => {
    const alertBox = document.getElementById('adminDataAlert');
    if (alertBox) alertBox.style.display = 'none';

    try {
      const resp = await callBackend({
        action: 'getDashboardData',
        token: session.token
      });

      if (!resp || !resp.success) {
        if (resp?.code === 'UNAUTHORIZED' || resp?.code === 'AUTH_NOT_CONFIGURED') {
          clearSession();
          showAuthGate(resp.message || 'Sesi berakhir. Silakan login kembali.');
          return;
        }
        throw new Error(resp?.message || 'Gagal mengambil data dashboard dari backend.');
      }

      const rawRows = Array.isArray(resp.bookings) ? resp.bookings : [];
      cachedBookings = rawRows.map(normalizeRow);
      cachedSheetMeta = {
        sheetName: resp.sheetName || 'BOOKINGS',
        totalRows: rawRows.length,
        fetchedAt: resp.fetchedAt || new Date().toISOString()
      };

      showDashboard(session.username);
      renderAllModules();
    } catch (err) {
      if (alertBox) {
        alertBox.textContent = `Gagal memuat data Google Sheets: ${err.message}`;
        alertBox.style.display = 'block';
      }
      showDashboard(session.username);
      renderAllModules();
    }
  };

  const initGateLoginForm = () => {
    const form = document.getElementById('adminGateLoginForm');
    if (!form) return;

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const username = document.getElementById('adminUsernameInput')?.value.trim();
      const password = document.getElementById('adminPasswordInput')?.value || '';
      const btn = document.getElementById('btnAdminLoginSubmit');
      const alertBox = document.getElementById('adminAuthAlert');

      if (alertBox) alertBox.style.display = 'none';
      if (btn) {
        btn.disabled = true;
        btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Memverifikasi...';
      }

      try {
        const resp = await callBackend({
          action: 'adminLogin',
          username,
          password
        });

        if (!resp || !resp.success || !resp.token) {
          throw new Error(resp?.message || 'Autentikasi gagal. Periksa kredensial atau konfigurasi backend.');
        }

        const session = {
          token: resp.token,
          expiresAt: resp.expiresAt,
          username: resp.username || username
        };
        saveSession(session);
        await loadDashboardData(session);
      } catch (err) {
        clearSession();
        showAuthGate(err.message);
      } finally {
        if (btn) {
          btn.disabled = false;
          btn.innerHTML = '<i class="fa-solid fa-lock-open"></i> Masuk ke Dashboard';
        }
      }
    });
  };

  const initDashboardControls = () => {
    const doRefresh = () => {
      const session = getStoredSession();
      if (!session) { showAuthGate('Sesi Anda telah berakhir. Silakan login kembali.'); return; }
      loadDashboardData(session);
    };

    document.getElementById('btnRefreshDashboard')?.addEventListener('click', doRefresh);
    document.getElementById('btnMobileRefresh')?.addEventListener('click', doRefresh);

    document.getElementById('btnAdminLogout')?.addEventListener('click', async () => {
      const session = getStoredSession();
      clearSession();
      if (session?.token) {
        try { await callBackend({ action: 'adminLogout', token: session.token }); } catch (e) { /* ignore */ }
      }
      showAuthGate('Anda telah keluar dari Admin Dashboard.');
    });

    // Seasonal config
    const cfg = getSeasonalThresholds();
    const lowIn  = document.getElementById('thresholdLowInput');
    const highIn = document.getElementById('thresholdHighInput');
    if (lowIn)  lowIn.value  = cfg.low;
    if (highIn) highIn.value = cfg.high;

    document.getElementById('btnApplySeasonalConfig')?.addEventListener('click', () => {
      const low  = Number(lowIn?.value || 80);
      const high = Number(highIn?.value || 120);
      if (low <= 0 || high <= low) return;
      localStorage.setItem(SEASONAL_CFG_KEY, JSON.stringify({ low, high }));
      renderSeasonalAnalytics(getMonthlyStats(cachedBookings));
    });

    // Mobile navbar toggle
    const toggle = document.getElementById('mobileToggle');
    const menu   = document.getElementById('navMenu');
    toggle?.addEventListener('click', () => {
      const isOpen = menu.classList.toggle('open');
      toggle.classList.toggle('active', isOpen);
      toggle.setAttribute('aria-expanded', isOpen);
    });
  };

  /* ==================== BOOTSTRAP ==================== */

  document.addEventListener('DOMContentLoaded', () => {
    initGateLoginForm();
    initDashboardControls();

    const session = getStoredSession();
    if (!session) {
      showAuthGate();
      return;
    }
    loadDashboardData(session);
  });

})();
