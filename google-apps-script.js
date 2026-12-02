/**
 * ===================================================================
 * IELTS-Etips - Google Apps Script Backend for Booking & Admin Analytics
 * ===================================================================
 *
 * PANDUAN DEPLOYMENT & KONFIGURASI ADMIN:
 * 1. Buka Google Spreadsheet Anda > Ekstensi (Extensions) > Apps Script.
 * 2. Ganti seluruh isi kode dengan isi file ini, lalu klik Simpan (Ctrl+S).
 * 3. KONFIGURASI KREDENSIAL ADMIN (WAJIB sebelum login Admin bisa digunakan):
 *    - Di Apps Script Editor, pilih fungsi `configureAdminAccount` di dropdown atas,
 *      atau atur Script Properties secara manual di Project Settings > Script Properties:
 *      - `ADMIN_USERNAME`      : username admin (misal: admin@ielts-etips.com)
 *      - `ADMIN_PASSWORD_SALT` : string acak untuk salt
 *      - `ADMIN_PASSWORD_HASH` : hash SHA-256 dari (salt + ":" + password)
 *    - Cara tercepat: jalankan fungsi `configureAdminAccount` satu kali dari editor
 *      (isi username & password sementara, jalankan, lalu hapus password plaintext dari editor).
 * 4. Klik "Deploy" > "Manage deployments" > Edit deployment aktif (ikon pensil) >
 *    Version: "New version" > Klik "Deploy".
 *    (Execute as: Me | Who has access: Anyone).
 *
 * KEAMANAN:
 * - Endpoint GET publik TIDAK mengembalikan data Google Sheets.
 * - Pengambilan data dashboard (`action: "getDashboardData"`) wajib menyertakan
 *   session token valid hasil `adminLogin` yang tersimpan di ScriptCache/Properties.
 * ===================================================================
 */

var SHEET_CANDIDATES_BOOKINGS = ["BOOKINGS", "Bookings"];
var SHEET_CANDIDATES_SETTINGS = ["SETTINGS", "Settings"];
var SESSION_TTL_SECONDS = 7200; // 2 jam

// Daftar Kolom Default (jika sheet baru dibuat dari nol)
var DEFAULT_HEADERS = [
  "Booking ID",
  "Timestamp",
  "Nama Lengkap",
  "WhatsApp",
  "Email",
  "Usia",
  "Domisili",
  "Tujuan IELTS",
  "Target Band",
  "Minat Skill",
  "Program",
  "Paket / Varian",
  "Total Bayar (Rp)",
  "Bank Tujuan",
  "Sumber Informasi",
  "Status Bukti Transfer",
  "Status Pembayaran",
  "Status Enrollment",
  "Catatan Siswa",
  "Tautan Bukti / Raw Info"
];

/**
 * Menu otomatis di Google Spreadsheet agar admin bisa setup akun tanpa menulis password di kode.
 */
function onOpen() {
  try {
    SpreadsheetApp.getUi()
      .createMenu("IELTS-Etips Admin")
      .addItem("Setup Akun Admin", "setupAdminAccountPrompt")
      .addItem("Cek Status Konfigurasi Admin", "checkAdminSetupStatus")
      .addToUi();
  } catch (e) {
    // Abaikan jika dijalankan di luar konteks UI Spreadsheet
  }
}

/**
 * Setup Akun Admin secara aman via dialog Google Spreadsheet (TANPA menulis password di kode).
 * Jalankan melalui menu Spreadsheet: IELTS-Etips Admin > Setup Akun Admin.
 */
function setupAdminAccountPrompt() {
  var ui = SpreadsheetApp.getUi();
  var userResp = ui.prompt(
    "Setup Akun Admin IELTS-Etips",
    "Masukkan Username / Email Admin:",
    ui.ButtonSet.OK_CANCEL
  );
  if (userResp.getSelectedButton() !== ui.Button.OK) return;

  var username = String(userResp.getResponseText() || "").trim().toLowerCase();
  if (!username) {
    ui.alert("Gagal", "Username admin tidak boleh kosong.", ui.ButtonSet.OK);
    return;
  }

  var passResp = ui.prompt(
    "Setup Password Admin",
    "Masukkan Password Admin (minimal 8 karakter):",
    ui.ButtonSet.OK_CANCEL
  );
  if (passResp.getSelectedButton() !== ui.Button.OK) return;

  var plainPassword = String(passResp.getResponseText() || "");
  if (plainPassword.length < 8) {
    ui.alert("Gagal", "Password minimal 8 karakter.", ui.ButtonSet.OK);
    return;
  }

  saveAdminCredentialsToProperties_(username, plainPassword);
  ui.alert(
    "Berhasil",
    "Akun admin untuk '" + username + "' berhasil disimpan dan diverifikasi di Script Properties.",
    ui.ButtonSet.OK
  );
}

/**
 * Helper internal: simpan & verifikasi langsung 3 properti admin di Script Properties.
 * Tidak pernah mencatat password, salt, atau hash ke Logger.
 */
function saveAdminCredentialsToProperties_(username, plainPassword) {
  var cleanUser = String(username || "").trim().toLowerCase();
  var pass = String(plainPassword || "");
  if (!cleanUser || !pass) {
    throw new Error("Username dan password wajib diisi.");
  }

  var salt = Utilities.getUuid();
  var hash = computeSha256Hex(salt + ":" + pass);
  var props = PropertiesService.getScriptProperties();

  props.setProperty("ADMIN_USERNAME", cleanUser);
  props.setProperty("ADMIN_PASSWORD_SALT", salt);
  props.setProperty("ADMIN_PASSWORD_HASH", hash);

  // Verifikasi baca ulang untuk memastikan properti benar-benar tersimpan
  var verifyUser = props.getProperty("ADMIN_USERNAME");
  var verifySalt = props.getProperty("ADMIN_PASSWORD_SALT");
  var verifyHash = props.getProperty("ADMIN_PASSWORD_HASH");

  if (!verifyUser || !verifySalt || !verifyHash) {
    throw new Error("Gagal memverifikasi penyimpanan Script Properties.");
  }

  Logger.log("Konfigurasi admin berhasil disimpan dan diverifikasi di Script Properties.");
}

/**
 * Fungsi berparameter untuk konfigurasi programatik (tanpa menyimpan password di source code).
 * Jika dijalankan langsung tanpa parameter dari editor, gunakan menu Spreadsheet:
 * IELTS-Etips Admin > Setup Akun Admin.
 */
function configureAdminAccount(username, plainPassword) {
  if (!username || !plainPassword) {
    throw new Error(
      "Untuk keamanan, jangan menulis password di kode. Buka Google Spreadsheet Anda > refresh halaman > klik menu 'IELTS-Etips Admin' > 'Setup Akun Admin'."
    );
  }
  saveAdminCredentialsToProperties_(username, plainPassword);
}

/**
 * Cek status keberadaan Script Properties admin (aman: tidak mencetak nilai rahasia).
 */
function checkAdminSetupStatus() {
  var props = PropertiesService.getScriptProperties();
  var hasUser = Boolean(String(props.getProperty("ADMIN_USERNAME") || "").trim());
  var hasSalt = Boolean(String(props.getProperty("ADMIN_PASSWORD_SALT") || "").trim());
  var hasHash = Boolean(String(props.getProperty("ADMIN_PASSWORD_HASH") || "").trim());
  var ready = hasUser && hasSalt && hasHash;

  var summary =
    "Status Konfigurasi Admin:\n" +
    "- ADMIN_USERNAME: " + (hasUser ? "TERSIMPAN" : "KOSONG") + "\n" +
    "- ADMIN_PASSWORD_SALT: " + (hasSalt ? "TERSIMPAN" : "KOSONG") + "\n" +
    "- ADMIN_PASSWORD_HASH: " + (hasHash ? "TERSIMPAN" : "KOSONG") + "\n" +
    "- Siap Login: " + (ready ? "YA" : "BELUM");

  Logger.log(summary);
  try {
    SpreadsheetApp.getUi().alert("Status Admin", summary, SpreadsheetApp.getUi().ButtonSet.OK);
  } catch (e) {
    // Jika dijalankan dari editor tanpa UI Spreadsheet, output sudah tercatat di Logger
  }
  return ready;
}

/**
 * Endpoint GET: Hanya mengembalikan status API (TIDAK mengekspos data Google Sheets).
 */
function doGet(e) {
  var sheet = findExistingSheet(SHEET_CANDIDATES_BOOKINGS);
  return createJsonResponse({
    success: true,
    system: "IELTS-ETIPS BOOKING API",
    status: "Online",
    authRequired: true,
    sheet: sheet ? sheet.getName() : "NOT_FOUND",
    columns: sheet ? sheet.getLastColumn() : 0
  });
}

/**
 * Endpoint POST: Menangani Booking baru DAN endpoint Admin (terproteksi token).
 */
function doPost(e) {
  try {
    var rawData = e && e.postData ? e.postData.contents : null;
    if (!rawData) {
      return createJsonResponse({ success: false, status: "error", message: "Payload kosong" });
    }

    var data;
    try {
      data = JSON.parse(rawData);
    } catch (err) {
      data = (e && e.parameter) ? e.parameter : {};
    }

    var action = data && data.action ? String(data.action) : "createBooking";

    if (action === "adminLogin") {
      return handleAdminLogin(data);
    }
    if (action === "verifySession") {
      return handleVerifySession(data);
    }
    if (action === "adminLogout") {
      return handleAdminLogout(data);
    }
    if (action === "getDashboardData") {
      return handleGetDashboardData(data);
    }

    // Default: simpan booking baru (alur Booking System yang sudah berjalan)
    return handleCreateBooking(data);

  } catch (error) {
    return createJsonResponse({
      success: false,
      status: "error",
      message: error.toString()
    });
  }
}

/**
 * Simpan data booking baru ke sheet BOOKINGS / Bookings tanpa merusak struktur yang ada.
 */
function handleCreateBooking(data) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = findExistingSheet(SHEET_CANDIDATES_BOOKINGS);

  if (!sheet) {
    sheet = ss.insertSheet("Bookings");
    sheet.appendRow(DEFAULT_HEADERS);
    formatHeaderRow(sheet, DEFAULT_HEADERS.length);
  }

  if (sheet.getLastRow() === 0) {
    sheet.appendRow(DEFAULT_HEADERS);
    formatHeaderRow(sheet, DEFAULT_HEADERS.length);
  }

  var timestamp = data.timestamp || new Date().toISOString();
  var bookingId = data.bookingId || ("ETP-" + Utilities.formatDate(new Date(), "GMT+7", "yyyyMMdd-HHmmss"));

  // Baca header aktual agar penulisan tetap aman
  var lastCol = sheet.getLastColumn();
  var headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0];

  // Jika sheet menggunakan 20 kolom standar, tulis berurutan; jika berbeda, petakan berdasarkan nama header
  if (lastCol === DEFAULT_HEADERS.length) {
    var rowValues = [
      bookingId,
      timestamp,
      data.fullName || "-",
      data.whatsapp || "-",
      data.email || "-",
      data.age || "-",
      data.domicile || "-",
      data.ieltsGoal || "-",
      data.targetBand || "-",
      data.skillInterest || "-",
      data.programName || "-",
      data.packageName || "-",
      Number(data.price) || 0,
      data.paymentBank || "-",
      data.marketingSource || "Lainnya",
      data.hasReceipt ? "Tersedia" : "Belum Diupload",
      data.paymentStatus || "Pending",
      data.enrollmentStatus || "Not Enrolled",
      data.notes || "-",
      data.receiptUrl || "-"
    ];
    sheet.appendRow(rowValues);
  } else {
    var mappedRow = mapDataToActualHeaders(headers, bookingId, timestamp, data);
    sheet.appendRow(mappedRow);
  }

  return createJsonResponse({
    success: true,
    status: "success",
    message: "Data booking berhasil disimpan di Google Sheets",
    bookingId: bookingId,
    rowNumber: sheet.getLastRow()
  });
}

/**
 * Login Admin: Validasi username & password terhadap Script Properties.
 */
function handleAdminLogin(data) {
  var props = PropertiesService.getScriptProperties();
  var configuredUser = String(props.getProperty("ADMIN_USERNAME") || "").trim().toLowerCase();
  var configuredSalt = String(props.getProperty("ADMIN_PASSWORD_SALT") || "").trim();
  var configuredHash = String(props.getProperty("ADMIN_PASSWORD_HASH") || "").trim();

  if (!configuredUser || !configuredSalt || !configuredHash) {
    return createJsonResponse({
      success: false,
      code: "AUTH_NOT_CONFIGURED",
      message: "Autentikasi admin belum dikonfigurasi di Google Apps Script (Script Properties)."
    });
  }

  var inputUser = String(data.username || "").trim().toLowerCase();
  var inputPass = String(data.password || "");

  if (!inputUser || !inputPass) {
    return createJsonResponse({
      success: false,
      code: "MISSING_CREDENTIALS",
      message: "Username dan password wajib diisi."
    });
  }

  var candidateHash = computeSha256Hex(configuredSalt + ":" + inputPass);
  if (inputUser !== configuredUser || !constantTimeEquals(candidateHash, configuredHash)) {
    return createJsonResponse({
      success: false,
      code: "INVALID_CREDENTIALS",
      message: "Username atau password admin tidak valid."
    });
  }

  var token = Utilities.getUuid() + "-" + Utilities.getUuid().slice(0, 8);
  var expiresAt = Date.now() + (SESSION_TTL_SECONDS * 1000);
  var sessionPayload = JSON.stringify({
    username: configuredUser,
    expiresAt: expiresAt
  });

  CacheService.getScriptCache().put("ADMIN_SESSION_" + token, sessionPayload, SESSION_TTL_SECONDS);

  return createJsonResponse({
    success: true,
    token: token,
    expiresAt: expiresAt,
    username: configuredUser
  });
}

/**
 * Verifikasi token session admin.
 */
function handleVerifySession(data) {
  var session = validateAdminToken(data.token);
  if (!session) {
    return createJsonResponse({
      success: false,
      code: "UNAUTHORIZED",
      message: "Sesi tidak valid atau telah berakhir."
    });
  }
  return createJsonResponse({
    success: true,
    username: session.username,
    expiresAt: session.expiresAt
  });
}

/**
 * Logout Admin: Hapus token dari ScriptCache.
 */
function handleAdminLogout(data) {
  var token = String(data.token || "").trim();
  if (token) {
    CacheService.getScriptCache().remove("ADMIN_SESSION_" + token);
  }
  return createJsonResponse({ success: true });
}

/**
 * Ambil data aktual Google Sheets untuk Admin Dashboard (WAJIB token valid).
 */
function handleGetDashboardData(data) {
  var session = validateAdminToken(data.token);
  if (!session) {
    return createJsonResponse({
      success: false,
      code: "UNAUTHORIZED",
      message: "Akses ditolak. Silakan login sebagai admin terlebih dahulu."
    });
  }

  var bookingSheet = findExistingSheet(SHEET_CANDIDATES_BOOKINGS);
  if (!bookingSheet) {
    return createJsonResponse({
      success: false,
      code: "SHEET_NOT_FOUND",
      message: "Sheet BOOKINGS / Bookings tidak ditemukan di spreadsheet."
    });
  }

  var bookingResult = readSheetAsObjects(bookingSheet);
  var settingsSheet = findExistingSheet(SHEET_CANDIDATES_SETTINGS);
  var settingsResult = settingsSheet ? readSheetAsObjects(settingsSheet) : { headers: [], rows: [] };

  return createJsonResponse({
    success: true,
    fetchedAt: new Date().toISOString(),
    sheetName: bookingSheet.getName(),
    columnCount: bookingResult.headers.length,
    headers: bookingResult.headers,
    totalRows: bookingResult.rows.length,
    bookings: bookingResult.rows,
    settingsHeaders: settingsResult.headers,
    settings: settingsResult.rows
  });
}

/* ======================== HELPERS ======================== */

function validateAdminToken(token) {
  var t = String(token || "").trim();
  if (!t) return null;
  var raw = CacheService.getScriptCache().get("ADMIN_SESSION_" + t);
  if (!raw) return null;
  try {
    var parsed = JSON.parse(raw);
    if (!parsed || !parsed.expiresAt || Number(parsed.expiresAt) <= Date.now()) {
      CacheService.getScriptCache().remove("ADMIN_SESSION_" + t);
      return null;
    }
    return parsed;
  } catch (e) {
    return null;
  }
}

function findExistingSheet(candidates) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  for (var i = 0; i < candidates.length; i++) {
    var s = ss.getSheetByName(candidates[i]);
    if (s) return s;
  }
  return null;
}

function readSheetAsObjects(sheet) {
  var lastRow = sheet.getLastRow();
  var lastCol = sheet.getLastColumn();
  if (lastRow === 0 || lastCol === 0) {
    return { headers: [], rows: [] };
  }
  var values = sheet.getRange(1, 1, lastRow, lastCol).getValues();
  var headers = values[0].map(function (h) { return String(h || "").trim(); });
  var rows = [];
  for (var r = 1; r < values.length; r++) {
    var rowArr = values[r];
    var hasAnyValue = rowArr.some(function (cell) { return cell !== "" && cell !== null && cell !== undefined; });
    if (!hasAnyValue) continue;
    var obj = {};
    for (var c = 0; c < headers.length; c++) {
      var key = headers[c] || ("col_" + (c + 1));
      var val = rowArr[c];
      obj[key] = (val instanceof Date) ? val.toISOString() : val;
    }
    rows.push(obj);
  }
  return { headers: headers, rows: rows };
}

function mapDataToActualHeaders(headers, bookingId, timestamp, data) {
  return headers.map(function (h) {
    var key = String(h || "").toLowerCase().trim();
    if (key.indexOf("booking") !== -1 && key.indexOf("id") !== -1) return bookingId;
    if (key.indexOf("timestamp") !== -1 || key.indexOf("tanggal") !== -1 || key === "date") return timestamp;
    if (key.indexOf("nama") !== -1 || key === "name" || key === "full name") return data.fullName || "-";
    if (key.indexOf("whatsapp") !== -1 || key.indexOf("phone") !== -1 || key.indexOf("telp") !== -1) return data.whatsapp || "-";
    if (key.indexOf("email") !== -1) return data.email || "-";
    if (key.indexOf("usia") !== -1 || key === "age") return data.age || "-";
    if (key.indexOf("domisili") !== -1 || key.indexOf("city") !== -1) return data.domicile || "-";
    if (key.indexOf("tujuan") !== -1 || key.indexOf("goal") !== -1) return data.ieltsGoal || "-";
    if (key.indexOf("target") !== -1 || key.indexOf("band") !== -1) return data.targetBand || "-";
    if (key.indexOf("skill") !== -1) return data.skillInterest || "-";
    if (key.indexOf("program") !== -1) return data.programName || "-";
    if (key.indexOf("paket") !== -1 || key.indexOf("varian") !== -1) return data.packageName || "-";
    if (key.indexOf("total") !== -1 || key.indexOf("harga") !== -1 || key.indexOf("price") !== -1 || key.indexOf("bayar") !== -1) return Number(data.price) || 0;
    if (key.indexOf("bank") !== -1) return data.paymentBank || "-";
    if (key.indexOf("sumber") !== -1 || key.indexOf("source") !== -1 || key.indexOf("marketing") !== -1) return data.marketingSource || "Lainnya";
    if (key.indexOf("status") !== -1 && key.indexOf("pembayaran") !== -1) return data.paymentStatus || "Pending";
    if (key.indexOf("payment") !== -1 && key.indexOf("status") !== -1) return data.paymentStatus || "Pending";
    if (key.indexOf("enrollment") !== -1) return data.enrollmentStatus || "Not Enrolled";
    if (key.indexOf("catatan") !== -1 || key.indexOf("notes") !== -1) return data.notes || "-";
    return "-";
  });
}

function computeSha256Hex(text) {
  var digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, text, Utilities.Charset.UTF_8);
  return digest.map(function (b) {
    var v = (b < 0) ? b + 256 : b;
    var hex = v.toString(16);
    return hex.length === 1 ? "0" + hex : hex;
  }).join("");
}

function constantTimeEquals(a, b) {
  if (a.length !== b.length) return false;
  var diff = 0;
  for (var i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function createJsonResponse(obj) {
  var output = ContentService.createTextOutput(JSON.stringify(obj));
  output.setMimeType(ContentService.MimeType.JSON);
  return output;
}

function formatHeaderRow(sheet, colCount) {
  var headerRange = sheet.getRange(1, 1, 1, colCount);
  headerRange.setBackground("#0F172A");
  headerRange.setFontColor("#F59E0B");
  headerRange.setFontWeight("bold");
  sheet.setFrozenRows(1);
}
