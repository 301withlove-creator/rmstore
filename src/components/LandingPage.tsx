import { useState } from 'react';
import { ArrowRight, Check, Copy, Lock, MessageSquareText, ShieldCheck, Smartphone, Terminal } from 'lucide-react';
import type { HostConfig } from '../types';
import { CodeBlock } from './CodeBlock';
import { copyToClipboard } from '../utils/crypto';

interface LandingPageProps {
  hostConfig: HostConfig;
  signingIn: boolean;
  authError: string | null;
  onSignIn: () => void;
}

type LangKey = 'curl' | 'nodejs' | 'php' | 'python';

export function LandingPage({ hostConfig, signingIn, authError, onSignIn }: LandingPageProps) {
  const [lang, setLang] = useState<LangKey>('curl');
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [heroImgFailed, setHeroImgFailed] = useState(false);

  const snippets: Record<LangKey, { label: string; lang: string; code: string }> = {
    curl: {
      label: 'cURL',
      lang: 'bash',
      code: `curl -X POST ${hostConfig.endpoints.sendOtp} \\
  -H "Authorization: Bearer nusa_live_API_KEY_ANDA" \\
  -H "Content-Type: application/json" \\
  -d '{
    "phone": "6281234567890",
    "app_name": "TokoAnda",
    "code_length": 6,
    "expiry_minutes": 5
  }'`,
    },
    nodejs: {
      label: 'Node.js',
      lang: 'javascript',
      code: `const res = await fetch('${hostConfig.endpoints.sendOtp}', {
  method: 'POST',
  headers: {
    'Authorization': 'Bearer ' + process.env.NUSAOTP_API_KEY,
    'Content-Type': 'application/json',
  },
  body: JSON.stringify({
    phone: '6281234567890',
    app_name: 'TokoAnda',
    code_length: 6,
    expiry_minutes: 5,
  }),
});

const data = await res.json();
console.log(data.challenge_id);`,
    },
    php: {
      label: 'PHP',
      lang: 'php',
      code: `$ch = curl_init('${hostConfig.endpoints.sendOtp}');
curl_setopt_array($ch, [
  CURLOPT_POST => true,
  CURLOPT_RETURNTRANSFER => true,
  CURLOPT_HTTPHEADER => [
    'Authorization: Bearer ' . getenv('NUSAOTP_API_KEY'),
    'Content-Type: application/json',
  ],
  CURLOPT_POSTFIELDS => json_encode([
    'phone' => '6281234567890',
    'app_name' => 'TokoAnda',
    'code_length' => 6,
    'expiry_minutes' => 5,
  ]),
]);
$response = json_decode(curl_exec($ch), true);`,
    },
    python: {
      label: 'Python',
      lang: 'python',
      code: `import os, requests

res = requests.post(
    "${hostConfig.endpoints.sendOtp}",
    headers={"Authorization": f"Bearer {os.environ['NUSAOTP_API_KEY']}"},
    json={
        "phone": "6281234567890",
        "app_name": "TokoAnda",
        "code_length": 6,
        "expiry_minutes": 5,
    },
)
print(res.json())`,
    },
  };

  const handleCopyBaseUrl = async () => {
    const ok = await copyToClipboard(hostConfig.apiBaseUrl);
    if (ok) {
      setCopiedUrl(true);
      setTimeout(() => setCopiedUrl(false), 1800);
    }
  };

  return (
    <div className="min-h-screen bg-white text-slate-900 flex flex-col">
      {/* Top Bar Contract: exactly 3 zones separated by gap-8 */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur border-b border-slate-200">
        <div className="max-w-6xl mx-auto px-6 h-16 flex items-center justify-between gap-8">
          <a
            href="#beranda"
            className="text-lg font-bold tracking-tight text-slate-900 font-display whitespace-nowrap shrink-0"
          >
            NusaOTP
          </a>

          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600">
            <a href="#fitur" className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0">
              Fitur
            </a>
            <a href="#integrasi" className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0">
              Integrasi API
            </a>
            <a href="#arsitektur" className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0">
              Arsitektur
            </a>
            <a href="#keamanan" className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0">
              Keamanan
            </a>
          </nav>

          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={onSignIn}
              disabled={signingIn}
              className="px-4 py-2 text-sm font-medium text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {signingIn ? 'Memproses...' : 'Masuk Dashboard'}
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1">
        {/* Hero Section */}
        <section id="beranda" className="border-b border-slate-200 bg-slate-50/70">
          <div className="max-w-6xl mx-auto px-6 py-16 lg:py-20 grid lg:grid-cols-12 gap-10 lg:gap-12 items-stretch">
            <div className="lg:col-span-6 flex flex-col justify-center">
              <p className="text-sm font-medium text-emerald-700 mb-3">
                Gateway WhatsApp Baileys · Database Persisten
              </p>
              <h1 className="text-[clamp(2.25rem,3.6vw,3.25rem)] font-bold tracking-tight leading-[1.1] text-slate-900 mb-5">
                Pengiriman OTP WhatsApp dan API integrasi untuk setiap website.
              </h1>
              <p className="text-base text-slate-600 leading-relaxed max-w-xl mb-8">
                Hubungkan perangkat WhatsApp via QR atau kode pairing Baileys, kelola pengguna dan kuota di database cloud, lalu kirim serta verifikasi OTP dengan URL API yang otomatis mengikuti domain hosting Anda.
              </p>

              <div className="flex flex-wrap items-center gap-3 mb-6">
                <button
                  type="button"
                  onClick={onSignIn}
                  disabled={signingIn}
                  className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {signingIn ? 'Menghubungkan Akun...' : 'Masuk dengan Google'}
                  <ArrowRight className="w-4 h-4" />
                </button>
                <a
                  href="#integrasi"
                  className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-slate-700 hover:text-slate-900 bg-white border border-slate-200 hover:border-slate-300 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  Lihat Contoh API
                </a>
              </div>

              {authError && (
                <p className="text-sm text-red-700 mb-4" role="alert">
                  {authError}
                </p>
              )}

              {/* Live auto-detected base URL strip */}
              <div className="pt-5 border-t border-slate-200">
                <p className="text-xs text-slate-500 mb-1.5">
                  Base URL API aktif terdeteksi otomatis dari hosting ini
                </p>
                <div className="flex items-center gap-2 bg-white border border-slate-200 rounded-lg px-3.5 py-2">
                  <code className="text-xs sm:text-sm font-mono text-slate-800 truncate flex-1">
                    {hostConfig.apiBaseUrl}
                  </code>
                  <button
                    type="button"
                    onClick={handleCopyBaseUrl}
                    className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {copiedUrl ? <Check className="w-3.5 h-3.5 text-emerald-700" /> : <Copy className="w-3.5 h-3.5" />}
                    {copiedUrl ? 'Tersalin' : 'Salin'}
                  </button>
                </div>
              </div>
            </div>

            <div className="lg:col-span-6 flex items-stretch">
              <div className="w-full min-h-[280px] rounded-xl overflow-hidden border border-slate-200 bg-white flex items-center justify-center">
                {!heroImgFailed ? (
                  <img
                    src="/src/assets/images/hero_otp_gateway_1798211627128.jpg"
                    alt="Ilustrasi arsitektur relay verifikasi OTP NusaOTP"
                    referrerPolicy="no-referrer"
                    onError={() => setHeroImgFailed(true)}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div className="p-8 text-center flex flex-col items-center justify-center gap-3 text-slate-500">
                    <Smartphone className="w-10 h-10 text-emerald-700" />
                    <p className="text-sm font-medium text-slate-700">Baileys OTP Relay</p>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* 4-column summary strip below hero split */}
          <div className="border-t border-slate-200 bg-white">
            <div className="max-w-6xl mx-auto px-6 py-6 grid grid-cols-2 lg:grid-cols-4 gap-6 divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
              <div className="pt-2 lg:pt-0 lg:pr-6">
                <p className="text-sm font-semibold text-slate-900">URL Otomatis</p>
                <p className="text-xs text-slate-500 mt-1">
                  Endpoint dan contoh kode menyesuaikan domain hosting tanpa edit manual.
                </p>
              </div>
              <div className="pt-4 lg:pt-0 lg:px-6">
                <p className="text-sm font-semibold text-slate-900">Database Cloud</p>
                <p className="text-xs text-slate-500 mt-1">
                  Seluruh pengguna, kunci API, perangkat, templat, dan log tersimpan di Firestore.
                </p>
              </div>
              <div className="pt-4 lg:pt-0 lg:px-6">
                <p className="text-sm font-semibold text-slate-900">Baileys Multi-Device</p>
                <p className="text-xs text-slate-500 mt-1">
                  Tautkan nomor WhatsApp lewat pemindaian QR atau kode pairing 8 digit.
                </p>
              </div>
              <div className="pt-4 lg:pt-0 lg:pl-6">
                <p className="text-sm font-semibold text-slate-900">Keamanan Kunci API</p>
                <p className="text-xs text-slate-500 mt-1">
                  Hanya hash SHA-256 kunci API yang disimpan; kode OTP diverifikasi dengan HMAC.
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* Features Section */}
        <section id="fitur" className="max-w-6xl mx-auto px-6 py-20">
          <div className="max-w-2xl mb-12">
            <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 mb-3">
              Dirancang untuk integrasi cepat dan pengelolaan tim
            </h2>
            <p className="text-slate-600 text-base">
              Satu dashboard terpadu untuk mengelola koneksi WhatsApp, membatasi akses per pengguna, dan memantau status pengiriman OTP.
            </p>
          </div>

          <div className="grid md:grid-cols-3 gap-8 border-t border-slate-200 pt-10">
            <div>
              <div className="w-9 h-9 rounded-lg bg-slate-100 flex items-center justify-center text-slate-900 mb-4">
                <MessageSquareText className="w-4.5 h-4.5" />
              </div>
              <h3 className="text-base font-semibold text-slate-900 mb-2">01. Kirim & Verifikasi OTP</h3>
              <p className="text-sm text-slate-600 leading-relaxed">
                Buat kode OTP acak secara kriptografis, sesuaikan templat pesan, atur masa kedaluwarsa, dan verifikasi kode lewat satu panggilan API.
              </p>
            </div>
            <div>
              <div className="w-9 h-9 rounded-lg bg-slate-100 flex items-center justify-center text-slate-900 mb-4">
                <ShieldCheck className="w-4.5 h-4.5" />
              </div>
              <h3 className="text-base font-semibold text-slate-900 mb-2">02. Manajemen Pengguna & RBAC</h3>
              <p className="text-sm text-slate-600 leading-relaxed">
                Atur peran admin, operator, atau pengguna biasa, aktifkan atau tangguhkan akun, serta kelola kuota OTP bulanan langsung dari database.
              </p>
            </div>
            <div>
              <div className="w-9 h-9 rounded-lg bg-slate-100 flex items-center justify-center text-slate-900 mb-4">
                <Terminal className="w-4.5 h-4.5" />
              </div>
              <h3 className="text-base font-semibold text-slate-900 mb-2">03. Dokumentasi Siap Salin</h3>
              <p className="text-sm text-slate-600 leading-relaxed">
                Dokumentasi interaktif dalam Bahasa Indonesia untuk cURL, Node.js, PHP, dan Python dengan pengujian langsung dari browser.
              </p>
            </div>
          </div>
        </section>

        {/* Interactive Code Preview */}
        <section id="integrasi" className="bg-slate-50 border-y border-slate-200 py-20">
          <div className="max-w-6xl mx-auto px-6 grid lg:grid-cols-12 gap-10 items-start">
            <div className="lg:col-span-5">
              <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 mb-3">
                Siap dipakai dari bahasa apa pun
              </h2>
              <p className="text-sm sm:text-base text-slate-600 leading-relaxed mb-6">
                Setiap contoh kode di bawah sudah terisi otomatis dengan alamat hosting saat ini (<span className="font-mono text-slate-800 text-xs">{hostConfig.hosting.host}</span>). Pindahkan server ke domain baru, semua endpoint langsung menyesuaikan.
              </p>

              <div className="divide-y divide-slate-200 border-t border-slate-200 text-sm">
                <div className="py-3 flex items-center justify-between gap-4">
                  <span className="font-mono text-xs text-emerald-700 font-semibold">POST</span>
                  <span className="font-mono text-xs text-slate-800 truncate flex-1">/api/v1/otp/send</span>
                  <span className="text-xs text-slate-500">Kirim OTP</span>
                </div>
                <div className="py-3 flex items-center justify-between gap-4">
                  <span className="font-mono text-xs text-emerald-700 font-semibold">POST</span>
                  <span className="font-mono text-xs text-slate-800 truncate flex-1">/api/v1/otp/verify</span>
                  <span className="text-xs text-slate-500">Verifikasi OTP</span>
                </div>
                <div className="py-3 flex items-center justify-between gap-4">
                  <span className="font-mono text-xs text-emerald-700 font-semibold">POST</span>
                  <span className="font-mono text-xs text-slate-800 truncate flex-1">/api/v1/messages/send</span>
                  <span className="text-xs text-slate-500">Pesan kustom</span>
                </div>
                <div className="py-3 flex items-center justify-between gap-4">
                  <span className="font-mono text-xs text-slate-700 font-semibold">GET</span>
                  <span className="font-mono text-xs text-slate-800 truncate flex-1">/api/v1/status</span>
                  <span className="text-xs text-slate-500">Cek koneksi</span>
                </div>
              </div>
            </div>

            <div className="lg:col-span-7">
              <div className="inline-flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg mb-3">
                {(Object.keys(snippets) as LangKey[]).map((key) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setLang(key)}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      lang === key
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {snippets[key].label}
                  </button>
                ))}
              </div>
              <CodeBlock
                title={`POST /api/v1/otp/send`}
                language={snippets[lang].lang}
                code={snippets[lang].code}
              />
            </div>
          </div>
        </section>

        {/* Architecture & Security */}
        <section id="arsitektur" className="max-w-6xl mx-auto px-6 py-20">
          <div id="keamanan" className="grid md:grid-cols-2 gap-12">
            <div>
              <h2 className="text-xl font-bold text-slate-900 mb-3">Alur Kerja OTP End-to-End</h2>
              <ol className="space-y-4 text-sm text-slate-600 border-t border-slate-200 pt-5">
                <li className="flex gap-3">
                  <span className="font-mono text-xs text-slate-400 pt-0.5 tabular-nums">01</span>
                  <span>Website Anda memanggil <code className="font-mono text-xs text-slate-800">/api/v1/otp/send</code> menggunakan API Key di header <code className="font-mono text-xs text-slate-800">Authorization</code>.</span>
                </li>
                <li className="flex gap-3">
                  <span className="font-mono text-xs text-slate-400 pt-0.5 tabular-nums">02</span>
                  <span>Server menghasilkan kode acak, menyimpan hash HMAC sementara, lalu mengirim pesan lewat sesi WhatsApp Baileys.</span>
                </li>
                <li className="flex gap-3">
                  <span className="font-mono text-xs text-slate-400 pt-0.5 tabular-nums">03</span>
                  <span>Pengguna memasukkan kode di website Anda, lalu website memanggil <code className="font-mono text-xs text-slate-800">/api/v1/otp/verify</code> untuk validasi aman.</span>
                </li>
                <li className="flex gap-3">
                  <span className="font-mono text-xs text-slate-400 pt-0.5 tabular-nums">04</span>
                  <span>Riwayat pengiriman (tanpa kode OTP mentah) tersimpan di database cloud beserta notifikasi webhook opsional.</span>
                </li>
              </ol>
            </div>
            <div>
              <div className="flex items-center gap-2 mb-3">
                <Lock className="w-4 h-4 text-emerald-700" />
                <h2 className="text-xl font-bold text-slate-900">Praktik Keamanan Bawaan</h2>
              </div>
              <ul className="space-y-3 text-sm text-slate-600 border-t border-slate-200 pt-5">
                <li>Kunci API hanya ditampilkan sekali saat dibuat dan disimpan sebagai hash SHA-256 di database.</li>
                <li>Kode OTP dibandingkan menggunakan perbandingan konstan-waktu dengan batas 5 kali percobaan.</li>
                <li>Aturan database membatasi akses profil dan riwayat hanya kepada pemilik akun atau administrator terverifikasi.</li>
                <li>Pembatasan origin (CORS) dan rate limit per menit menjaga API dari penyalahgunaan lintas domain.</li>
              </ul>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-slate-200 bg-white">
        <div className="max-w-6xl mx-auto px-6 py-6 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-slate-500">
          <span>NusaOTP · Platform Gateway WhatsApp OTP</span>
          <span className="font-mono truncate max-w-full">{hostConfig.baseUrl}</span>
        </div>
      </footer>
    </div>
  );
}
