/**
 * ===================================================================
 * IELTS-Etips - Booking System Configuration
 * ===================================================================
 * File ini menyimpan SELURUH konfigurasi operasional sistem booking:
 * - Nomor WhatsApp admin resmi
 * - Rekening bank resmi (HANYA 4 rekening di bawah, jangan ditambah)
 * - Endpoint webhook Google Sheets / Make.com
 * - Template pesan WhatsApp otomatis
 * - Status pembayaran dan enrollment
 *
 * Untuk memperbarui nomor WA atau nomor rekening, cukup edit file ini saja.
 * ===================================================================
 */

window.IELTS_BOOKING_CONFIG = {

  // --- KONTAK OPERASIONAL ADMIN (SATU NOMOR UNTUK SEMUA KEPERLUAN) ---
  admin: {
    name: 'Admin IELTS-Etips',
    whatsappNumber: '6281515528098',   // +62 815-1552-8098
    whatsappDisplay: '+62 815-1552-8098',
    email: 'admin@ielts-etips.com',
    operationalHours: 'Senin - Sabtu, 09.00 - 21.00 WIB'
  },

  // --- REKENING PEMBAYARAN RESMI (4 REKENING, TIDAK BOLEH DITAMBAH) ---
  // Semua atas nama: Maulita Mega K.
  bankAccounts: [
    {
      id: 'mandiri',
      bankName: 'Bank Mandiri',
      shortName: 'MANDIRI',
      accountNumber: '1710011044131',
      accountHolder: 'Maulita Mega K.',
      iconClass: 'fa-solid fa-building-columns',
      color: '#003F8A'
    },
    {
      id: 'bri',
      bankName: 'Bank BRI',
      shortName: 'BRI',
      accountNumber: '055501081344509',
      accountHolder: 'Maulita Mega K.',
      iconClass: 'fa-solid fa-building-columns',
      color: '#003399'
    },
    {
      id: 'bca',
      bankName: 'Bank BCA',
      shortName: 'BCA',
      accountNumber: '1400941714',
      accountNumberDisplay: '1400-9417-14',
      accountHolder: 'Maulita Mega K.',
      iconClass: 'fa-solid fa-building-columns',
      color: '#005AA7'
    },
    {
      id: 'bni',
      bankName: 'Bank BNI',
      shortName: 'BNI',
      accountNumber: '0459884395',
      accountHolder: 'Maulita Mega K.',
      iconClass: 'fa-solid fa-building-columns',
      color: '#FF6600'
    }
  ],

  // --- INTEGRASI GOOGLE SHEETS / WEBHOOK ---
  // Langkah setup: lihat file google-apps-script.js untuk panduan lengkap.
  // Isi URL di bawah setelah deploy Google Apps Script Web App.
  webhook: {
    enabled: true,
    url: 'https://script.google.com/macros/s/AKfycbwvmoxO_UpHsvzeov4i4GYlWhZhJxiOkaOI5lzWvWBUbsHiiNDy_kvC7EMj6lAlP-Gi/exec',              // Isi: 'https://script.google.com/macros/s/.../exec'
    secretToken: '',      // Opsional: token validasi keamanan
    timeoutMs: 10000,
    retryAttempts: 3
  },

  // --- STATUS SISTEM ---
  paymentStatuses: {
    PENDING: 'Pending',
    WAITING_VERIFICATION: 'Waiting Verification',
    PAID: 'Paid',
    REJECTED: 'Rejected'
  },

  enrollmentStatuses: {
    NOT_ENROLLED: 'Not Enrolled',
    ENROLLED: 'Enrolled',
    COMPLETED: 'Completed'
  },

  // --- TEMPLATE PESAN WHATSAPP OTOMATIS ---
  whatsappTemplates: {
    // Pesan siswa ke admin setelah booking berhasil
    studentToAdmin: (booking) => {
      const adminWa = window.IELTS_BOOKING_CONFIG.admin.whatsappDisplay;
      return (
        `*KONFIRMASI PEMBAYARAN — IELTS-ETIPS*\n\n` +
        `Halo Admin, saya telah melakukan pendaftaran dan ingin mengkonfirmasi pembayaran.\n\n` +
        `📋 *Detail Booking:*\n` +
        `• Booking ID : ${booking.bookingId}\n` +
        `• Nama       : ${booking.fullName}\n` +
        `• No. Telp   : ${booking.whatsapp}\n` +
        `• Program    : ${booking.programName}\n` +
        `• Harga      : ${booking.priceFormatted}\n` +
        `• Tanggal    : ${booking.createdAtFormatted || '-'}\n` +
        `• Pembayaran : ${booking.paymentBank} (${booking.paymentAccountNumber} a.n. ${booking.paymentAccountHolder}) — ${booking.paymentStatus}\n\n` +
        `Setelah menyelesaikan booking, silakan kirimkan bukti transfer secara manual melalui chat WhatsApp ini agar pembayaran dapat segera diverifikasi oleh admin IELTS-Etips.\n` +
        `Terima kasih! 🙏`
      );
    }
  },

  // --- STORAGE KEYS (Local Database Browser) ---
  storageKeys: {
    bookings: 'IELTS_ETIPS_BOOKING_RECORDS_V1',
    pendingSyncQueue: 'IELTS_ETIPS_SYNC_QUEUE_V1',
    adminAuthToken: 'IELTS_ETIPS_ADMIN_SESSION_TOKEN_V1'
  }
};
