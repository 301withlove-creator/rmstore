import { useState } from 'react';
import { Check, Copy, Loader2, Play } from 'lucide-react';
import type { HostConfig } from '../types';
import { CodeBlock } from './CodeBlock';
import { copyToClipboard } from '../utils/crypto';

interface ApiDocsViewProps {
  hostConfig: HostConfig;
  recentRawKey?: string | null;
}

type LangKey = 'curl' | 'nodejs' | 'php' | 'python' | 'go';
type EndpointKey = 'sendOtp' | 'verifyOtp' | 'sendMessage' | 'status';

export function ApiDocsView({ hostConfig, recentRawKey }: ApiDocsViewProps) {
  const [lang, setLang] = useState<LangKey>('curl');
  const [endpoint, setEndpoint] = useState<EndpointKey>('sendOtp');
  const [copiedBase, setCopiedBase] = useState(false);

  // Live tester state
  const [testKey, setTestKey] = useState(recentRawKey || '');
  const [testPhone, setTestPhone] = useState('6281234567890');
  const [testApp, setTestApp] = useState('WebsiteDemo');
  const [testChallengeId, setTestChallengeId] = useState('');
  const [testCode, setTestCode] = useState('');
  const [testSimulate, setTestSimulate] = useState(true);
  const [testing, setTesting] = useState(false);
  const [testOutput, setTestOutput] = useState<string>('');

  const keyPlaceholder = recentRawKey || 'nusa_live_API_KEY_ANDA';

  const getSnippet = (ep: EndpointKey, l: LangKey): string => {
    const url =
      ep === 'sendOtp'
        ? hostConfig.endpoints.sendOtp
        : ep === 'verifyOtp'
          ? hostConfig.endpoints.verifyOtp
          : ep === 'sendMessage'
            ? hostConfig.endpoints.sendMessage
            : hostConfig.endpoints.status;

    const payloads: Record<Exclude<EndpointKey, 'status'>, Record<string, unknown>> = {
      sendOtp: {
        phone: '6281234567890',
        app_name: 'TokoAnda',
        code_length: 6,
        expiry_minutes: 5,
      },
      verifyOtp: {
        challenge_id: 'otp_contoh123456',
        code: '123456',
      },
      sendMessage: {
        phone: '6281234567890',
        message: 'Pesanan #INV-2041 telah dikonfirmasi. Terima kasih!',
      },
    };

    if (ep === 'status') {
      if (l === 'curl') return `curl -X GET ${url} \\\n  -H "Authorization: Bearer ${keyPlaceholder}"`;
      if (l === 'nodejs') return `const res = await fetch('${url}', {\n  headers: { Authorization: 'Bearer ${keyPlaceholder}' },\n});\nconsole.log(await res.json());`;
      if (l === 'php') return `$res = file_get_contents('${url}', false, stream_context_create([\n  'http' => ['header' => "Authorization: Bearer ${keyPlaceholder}\\r\\n"]\n]));\necho $res;`;
      if (l === 'python') return `import requests\nr = requests.get("${url}", headers={"Authorization": "Bearer ${keyPlaceholder}"})\nprint(r.json())`;
      return `req, _ := http.NewRequest("GET", "${url}", nil)\nreq.Header.Set("Authorization", "Bearer ${keyPlaceholder}")\nresp, _ := http.DefaultClient.Do(req)`;
    }

    const bodyJson = JSON.stringify(payloads[ep], null, 2);

    if (l === 'curl') {
      return `curl -X POST ${url} \\\n  -H "Authorization: Bearer ${keyPlaceholder}" \\\n  -H "Content-Type: application/json" \\\n  -d '${bodyJson}'`;
    }
    if (l === 'nodejs') {
      return `const response = await fetch('${url}', {\n  method: 'POST',\n  headers: {\n    'Authorization': 'Bearer ${keyPlaceholder}',\n    'Content-Type': 'application/json',\n  },\n  body: JSON.stringify(${bodyJson}),\n});\n\nconst result = await response.json();\nconsole.log(result);`;
    }
    if (l === 'php') {
      return `<?php\n$ch = curl_init('${url}');\ncurl_setopt_array($ch, [\n  CURLOPT_POST => true,\n  CURLOPT_RETURNTRANSFER => true,\n  CURLOPT_HTTPHEADER => [\n    'Authorization: Bearer ${keyPlaceholder}',\n    'Content-Type: application/json',\n  ],\n  CURLOPT_POSTFIELDS => json_encode(${bodyJson.replace(/\{/g, '[').replace(/\}/g, ']').replace(/": /g, '" => ')}),\n]);\n$response = curl_exec($ch);\ncurl_close($ch);\necho $response;`;
    }
    if (l === 'python') {
      return `import requests\n\nres = requests.post(\n    "${url}",\n    headers={"Authorization": "Bearer ${keyPlaceholder}"},\n    json=${bodyJson},\n)\nprint(res.json())`;
    }
    return `payload := bytes.NewBufferString(\`${bodyJson}\`)\nreq, _ := http.NewRequest("POST", "${url}", payload)\nreq.Header.Set("Authorization", "Bearer ${keyPlaceholder}")\nreq.Header.Set("Content-Type", "application/json")\nresp, _ := http.DefaultClient.Do(req)`;
  };

  const webhookSnippet = `import crypto from 'node:crypto';

export function verifyWebhookSignature(rawBody, signatureHeader, otpSecret) {
  const expected = 'sha256=' + crypto
    .createHmac('sha256', otpSecret)
    .update(rawBody)
    .digest('hex');
  return crypto.timingSafeEqual(
    Buffer.from(expected),
    Buffer.from(signatureHeader || '')
  );
}`;

  const handleRunTest = async (e: React.FormEvent) => {
    e.preventDefault();
    setTesting(true);
    setTestOutput('');
    try {
      const targetUrl =
        endpoint === 'status'
          ? hostConfig.endpoints.status
          : endpoint === 'sendOtp'
            ? hostConfig.endpoints.sendOtp
            : endpoint === 'verifyOtp'
              ? hostConfig.endpoints.verifyOtp
              : hostConfig.endpoints.sendMessage;

      const init: RequestInit = {
        method: endpoint === 'status' ? 'GET' : 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(testKey.trim() ? { Authorization: `Bearer ${testKey.trim()}` } : {}),
        },
      };

      if (endpoint === 'sendOtp') {
        init.body = JSON.stringify({
          phone: testPhone,
          app_name: testApp,
          code_length: 6,
          expiry_minutes: 5,
          simulate: testSimulate,
        });
      } else if (endpoint === 'verifyOtp') {
        init.body = JSON.stringify({
          challenge_id: testChallengeId,
          code: testCode,
        });
      } else if (endpoint === 'sendMessage') {
        init.body = JSON.stringify({
          phone: testPhone,
          message: `Pesan uji integrasi dari ${testApp}`,
        });
      }

      const res = await fetch(targetUrl, init);
      const data = await res.json();
      setTestOutput(`HTTP ${res.status}\n${JSON.stringify(data, null, 2)}`);

      if (endpoint === 'sendOtp' && data?.challenge_id) {
        setTestChallengeId(String(data.challenge_id));
        if (data.sandbox_code) setTestCode(String(data.sandbox_code));
      }
    } catch (err) {
      setTestOutput(`Error: ${err instanceof Error ? err.message : 'Gagal menghubungi endpoint.'}`);
    } finally {
      setTesting(false);
    }
  };

  const handleCopyBase = async () => {
    const ok = await copyToClipboard(hostConfig.apiBaseUrl);
    if (ok) {
      setCopiedBase(true);
      setTimeout(() => setCopiedBase(false), 1800);
    }
  };

  return (
    <div className="space-y-8">
      {/* Dynamic Base URL banner */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="min-w-0">
          <h2 className="text-base font-semibold text-slate-900">Base URL API Otomatis</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Semua contoh kode di halaman ini otomatis mengikuti domain aktif tempat aplikasi dihosting.
          </p>
        </div>
        <div className="flex items-center gap-2 bg-slate-50 border border-slate-200 rounded-lg px-3.5 py-2 max-w-full">
          <code className="text-xs sm:text-sm font-mono text-slate-900 truncate">
            {hostConfig.apiBaseUrl}
          </code>
          <button
            type="button"
            onClick={handleCopyBase}
            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-emerald-800 hover:bg-emerald-100 bg-emerald-50 rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {copiedBase ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
            {copiedBase ? 'Tersalin' : 'Salin'}
          </button>
        </div>
      </div>

      {/* Endpoint selector + Code Generator */}
      <div className="grid lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-4 bg-white border border-slate-200 rounded-xl divide-y divide-slate-200 overflow-hidden">
          {[
            { id: 'sendOtp' as EndpointKey, method: 'POST', path: '/api/v1/otp/send', desc: 'Generate & kirim kode OTP WhatsApp' },
            { id: 'verifyOtp' as EndpointKey, method: 'POST', path: '/api/v1/otp/verify', desc: 'Verifikasi challenge OTP pengguna' },
            { id: 'sendMessage' as EndpointKey, method: 'POST', path: '/api/v1/messages/send', desc: 'Kirim notifikasi WhatsApp kustom' },
            { id: 'status' as EndpointKey, method: 'GET', path: '/api/v1/status', desc: 'Cek validitas key & status perangkat' },
          ].map((item) => {
            const active = endpoint === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setEndpoint(item.id)}
                className={`w-full text-left px-5 py-3.5 transition-colors cursor-pointer ${
                  active ? 'bg-emerald-50/70' : 'hover:bg-slate-50'
                }`}
              >
                <div className="flex items-center gap-2">
                  <span
                    className={`font-mono text-[11px] font-semibold ${
                      item.method === 'POST' ? 'text-emerald-700' : 'text-slate-700'
                    }`}
                  >
                    {item.method}
                  </span>
                  <code className="text-xs font-mono text-slate-900 truncate">{item.path}</code>
                </div>
                <p className="text-xs text-slate-500 mt-1">{item.desc}</p>
              </button>
            );
          })}
        </div>

        <div className="lg:col-span-8 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
              {([
                { id: 'curl', label: 'cURL' },
                { id: 'nodejs', label: 'Node.js' },
                { id: 'php', label: 'PHP' },
                { id: 'python', label: 'Python' },
                { id: 'go', label: 'Go' },
              ] as Array<{ id: LangKey; label: string }>).map((l) => (
                <button
                  key={l.id}
                  type="button"
                  onClick={() => setLang(l.id)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    lang === l.id
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {l.label}
                </button>
              ))}
            </div>
            <span className="text-xs text-slate-500 font-mono">
              Header: Authorization: Bearer {'<API_KEY>'}
            </span>
          </div>

          <CodeBlock
            title={`${endpoint === 'status' ? 'GET' : 'POST'} ${
              endpoint === 'sendOtp'
                ? '/api/v1/otp/send'
                : endpoint === 'verifyOtp'
                  ? '/api/v1/otp/verify'
                  : endpoint === 'sendMessage'
                    ? '/api/v1/messages/send'
                    : '/api/v1/status'
            }`}
            language={lang}
            code={getSnippet(endpoint, lang)}
          />
        </div>
      </div>

      {/* Interactive Live Tester */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
        <div>
          <h3 className="text-base font-semibold text-slate-900">Tester API Langsung</h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Uji endpoint <code className="font-mono">{endpoint}</code> langsung ke server hosting aktif ini menggunakan API Key yang baru dibuat.
          </p>
        </div>

        <form onSubmit={handleRunTest} className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4 items-end">
          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-slate-700 mb-1.5">API Key</label>
            <input
              type="text"
              value={testKey}
              onChange={(e) => setTestKey(e.target.value)}
              placeholder="nusa_live_..."
              className="w-full px-3.5 py-2 text-xs font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
            />
          </div>

          {(endpoint === 'sendOtp' || endpoint === 'sendMessage') && (
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">Nomor WA</label>
              <input
                type="tel"
                value={testPhone}
                onChange={(e) => setTestPhone(e.target.value)}
                className="w-full px-3.5 py-2 text-xs font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
            </div>
          )}

          {endpoint === 'sendOtp' && (
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">Nama Aplikasi</label>
              <input
                type="text"
                value={testApp}
                onChange={(e) => setTestApp(e.target.value)}
                className="w-full px-3.5 py-2 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
            </div>
          )}

          {endpoint === 'verifyOtp' && (
            <>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">Challenge ID</label>
                <input
                  type="text"
                  value={testChallengeId}
                  onChange={(e) => setTestChallengeId(e.target.value)}
                  placeholder="otp_..."
                  className="w-full px-3.5 py-2 text-xs font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">Kode OTP</label>
                <input
                  type="text"
                  value={testCode}
                  onChange={(e) => setTestCode(e.target.value)}
                  placeholder="123456"
                  className="w-full px-3.5 py-2 text-xs font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                />
              </div>
            </>
          )}

          <div className="sm:col-span-2 lg:col-span-4 flex flex-wrap items-center justify-between gap-4 pt-1">
            {endpoint === 'sendOtp' ? (
              <label className="inline-flex items-center gap-2 text-xs text-slate-600 cursor-pointer">
                <input
                  type="checkbox"
                  checked={testSimulate}
                  onChange={(e) => setTestSimulate(e.target.checked)}
                  className="rounded border-slate-300 text-emerald-700"
                />
                Sertakan <code className="font-mono">simulate: true</code> jika perangkat belum terhubung
              </label>
            ) : (
              <span />
            )}

            <button
              type="submit"
              disabled={testing}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
            >
              {testing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
              Jalankan Request
            </button>
          </div>
        </form>

        {testOutput && <CodeBlock title="Respons Server" language="json" code={testOutput} />}
      </div>

      {/* Webhook & Error Reference */}
      <div className="grid lg:grid-cols-2 gap-6">
        <div className="space-y-3">
          <h3 className="text-base font-semibold text-slate-900">Verifikasi Signature Webhook</h3>
          <p className="text-xs text-slate-600 leading-relaxed">
            Setiap callback webhook menyertakan header <code className="font-mono">X-NusaOTP-Signature</code> berformat HMAC-SHA256. Validasi tanda tangan ini di server Anda sebelum memproses event <code className="font-mono">otp.sent</code> atau <code className="font-mono">otp.verified</code>.
          </p>
          <CodeBlock title="webhook-verify.js" language="javascript" code={webhookSnippet} />
        </div>

        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden self-start">
          <div className="px-5 py-3.5 border-b border-slate-200">
            <h3 className="text-base font-semibold text-slate-900">Kode Respons & Error</h3>
          </div>
          <div className="divide-y divide-slate-200 text-xs">
            {[
              { code: '200', name: 'OK', desc: 'OTP terkirim atau berhasil diverifikasi.' },
              { code: '400', name: 'INVALID_PAYLOAD', desc: 'Nomor HP, challenge ID, atau kode OTP tidak valid.' },
              { code: '401', name: 'INVALID_API_KEY', desc: 'API Key salah, dicabut, atau belum disinkronkan.' },
              { code: '403', name: 'ORIGIN_NOT_ALLOWED', desc: 'Domain pemanggil tidak ada di daftar Allowed Origins.' },
              { code: '429', name: 'RATE_LIMIT_EXCEEDED', desc: 'Batas request per menit terlampaui.' },
              { code: '503', name: 'DEVICE_NOT_CONNECTED', desc: 'Perangkat Baileys belum ditautkan ke WhatsApp.' },
            ].map((row) => (
              <div key={row.code} className="px-5 py-3 flex items-start gap-3">
                <span className="font-mono font-semibold text-slate-900 tabular-nums w-8 shrink-0">
                  {row.code}
                </span>
                <div className="min-w-0">
                  <p className="font-mono text-slate-800">{row.name}</p>
                  <p className="text-slate-500 mt-0.5">{row.desc}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
