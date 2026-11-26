/* ==========================================================================
   MOON – Mail de alerta (función de Vercel + Brevo, plan gratis)

   Corre en Vercel, no en el navegador, así la API key de Brevo nunca queda
   expuesta en la página.

   La página manda un POST (formulario) con los mismos datos que usaba EmailJS:
     to_email, titulo, mensaje, paciente, bpm, spo2, caida, fecha

   Variables de entorno (Vercel > Settings > Environment Variables):
     BREVO_API_KEY       -> API key de Brevo (SMTP & API > API Keys)        (obligatoria)
     BREVO_SENDER_EMAIL  -> email remitente verificado en Brevo (Senders)  (obligatoria)
     BREVO_SENDER_NAME   -> nombre del remitente (opcional, por defecto: 🚨 Alerta MOON 🚨)
     BREVO_SUBJECT       -> asunto del mail      (opcional, por defecto: Emergencia Detectada)
     ALLOWED_ORIGINS     -> la misma que usa la llamada, ej: https://proyectomoon.github.io
   ========================================================================== */

// Plantilla del mail (la misma de EmailJS). Los {{campos}} se completan al enviar.
const PLANTILLA = `<div bgcolor="#0b0f1a" style="background-color:#0b0f1a;background-image:linear-gradient(#0b0f1a,#0b0f1a);padding:24px 12px;font-family:Arial,Helvetica,sans-serif;">
  <table align="center" width="100%" cellpadding="0" cellspacing="0" bgcolor="#1e2840" style="max-width:560px;background-color:#1e2840;background-image:linear-gradient(#1e2840,#1e2840);border-radius:12px;overflow:hidden;border:1px solid #263050;">

    <tr>
      <td bgcolor="#E24B4A" style="background-color:#E24B4A;background-image:linear-gradient(#E24B4A,#E24B4A);padding:20px 24px;color:#ffffff;">
        <div style="font-size:12px;letter-spacing:3px;font-weight:bold;color:#ffffff;">MOON · ALERTA DE EMERGENCIA</div>
        <div style="font-size:22px;font-weight:bold;margin-top:6px;color:#ffffff;">{{paciente}}</div>
      </td>
    </tr>

    <tr>
      <td bgcolor="#1e2840" style="background-color:#1e2840;background-image:linear-gradient(#1e2840,#1e2840);padding:24px;color:#e8edf5;font-size:15px;line-height:1.6;">
        <p style="margin:0 0 16px;color:#e8edf5;">El sistema MOON detectó una situación de riesgo.</p>
        <p style="margin:0 0 22px;padding:12px 14px;background-color:#3a2a3f;background-image:linear-gradient(#3a2a3f,#3a2a3f);border-left:4px solid #E24B4A;border-radius:4px;font-weight:bold;color:#f2a3a2;">{{mensaje}}</p>

        <div style="font-size:11px;letter-spacing:2px;font-weight:bold;color:#8fa8c8;margin-bottom:8px;">DATOS AL MOMENTO DE LA ALERTA</div>
        <table width="100%" cellpadding="0" cellspacing="0" bgcolor="#161d2e" style="background-color:#161d2e;background-image:linear-gradient(#161d2e,#161d2e);border:1px solid #263050;border-radius:8px;font-size:14px;">
          <tr>
            <td style="padding:11px 14px;border-bottom:1px solid #263050;color:#8a96a8;">Frecuencia cardíaca</td>
            <td style="padding:11px 14px;border-bottom:1px solid #263050;text-align:right;font-weight:bold;color:#e8edf5;">{{bpm}} bpm</td>
          </tr>
          <tr>
            <td style="padding:11px 14px;border-bottom:1px solid #263050;color:#8a96a8;">Oxígeno en sangre (SpO₂)</td>
            <td style="padding:11px 14px;border-bottom:1px solid #263050;text-align:right;font-weight:bold;color:#e8edf5;">{{spo2}} %</td>
          </tr>
          <tr>
            <td style="padding:11px 14px;border-bottom:1px solid #263050;color:#8a96a8;">Caída detectada</td>
            <td style="padding:11px 14px;border-bottom:1px solid #263050;text-align:right;font-weight:bold;color:#e8edf5;">{{caida}}</td>
          </tr>
          <tr>
            <td style="padding:11px 14px;color:#8a96a8;">Fecha y hora</td>
            <td style="padding:11px 14px;text-align:right;font-weight:bold;color:#e8edf5;">{{fecha}}</td>
          </tr>
        </table>

        <div style="margin-top:22px;padding:14px 16px;background-color:#161d2e;background-image:linear-gradient(#161d2e,#161d2e);border:1px solid #263050;border-left:4px solid #8fa8c8;border-radius:8px;color:#8a96a8;">
          <div style="font-weight:bold;margin-bottom:4px;color:#8fa8c8;">¿Qué hacer?</div>
          Comunicate con el paciente de inmediato. Si no responde, o si sabés que se cayó, acudí a su domicilio o llamá a emergencias (<b style="color:#e8edf5;">911</b>).
        </div>
      </td>
    </tr>

    <tr>
      <td bgcolor="#0b0f1a" style="background-color:#0b0f1a;background-image:linear-gradient(#0b0f1a,#0b0f1a);padding:16px 24px;color:#8a96a8;font-size:12px;text-align:center;line-height:1.6;">
        <div style="font-size:16px;font-weight:bold;letter-spacing:4px;color:#8fa8c8;margin-bottom:4px;">MOON</div>
        Aviso generado automáticamente.<br>
        Mientras la situación continúe, podés recibir avisos adicionales.
      </td>
    </tr>

  </table>
</div>`;

// Límite contra abusos: un mail por destinatario cada 15 segundos (best effort).
const MIN_GAP_MS = 15 * 1000;
const ultimos = new Map();

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function leerBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') return Object.fromEntries(new URLSearchParams(req.body));
  return {};
}

module.exports = async function handler(req, res) {
  const origin = req.headers.origin || '';
  const host = req.headers['x-forwarded-host'] || req.headers.host || '';
  const permitidos = String(process.env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
  let mismoSitio = false;
  try { mismoSitio = !!origin && new URL(origin).host === host; } catch (e) { /* origin inválido */ }
  const origenOk = mismoSitio || permitidos.includes(origin);

  if (origenOk) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Vary', 'Origin');
  }
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Usá POST.' });
  if (!origenOk) return res.status(403).json({ ok: false, error: 'Origen no permitido: ' + (origin || '(vacío)') + '. Agregalo en ALLOWED_ORIGINS.' });
  if (!process.env.BREVO_API_KEY || !process.env.BREVO_SENDER_EMAIL) {
    return res.status(500).json({ ok: false, error: 'Faltan variables de Brevo en Vercel (BREVO_API_KEY, BREVO_SENDER_EMAIL).' });
  }

  const b = leerBody(req);
  const to = String(b.to_email || '').trim().toLowerCase();
  if (!/^[a-z0-9._%+\-]+@[a-z0-9.\-]+\.[a-z]{2,}$/.test(to)) {
    return res.status(400).json({ ok: false, error: 'Email de destino inválido.' });
  }
  const ahora = Date.now();
  if (ahora - (ultimos.get(to) || 0) < MIN_GAP_MS) {
    return res.status(429).json({ ok: false, error: 'Se mandó un mail a esa dirección hace menos de 15 segundos.' });
  }
  ultimos.set(to, ahora);

  const titulo = String(b.titulo || 'Alerta MOON').slice(0, 120);
  const valores = {
    paciente: b.paciente || 'Paciente',
    mensaje: b.mensaje || titulo,
    bpm: b.bpm || '--',
    spo2: b.spo2 || '--',
    caida: b.caida || 'No',
    fecha: b.fecha || ''
  };
  // Misma plantilla que se usaba en EmailJS: se reemplaza cada {{campo}}
  const html = PLANTILLA.replace(/\{\{(\w+)\}\}/g, (m, k) => esc(valores[k] != null ? valores[k] : ''));
  const texto = 'MOON · ALERTA DE EMERGENCIA — ' + valores.paciente + '\n\n' +
    'El sistema MOON detectó una situación de riesgo.\n' + valores.mensaje + '\n\n' +
    'Frecuencia cardíaca: ' + valores.bpm + ' bpm\n' +
    'Oxígeno en sangre (SpO2): ' + valores.spo2 + ' %\n' +
    'Caída detectada: ' + valores.caida + '\n' +
    'Fecha y hora: ' + valores.fecha + '\n\n' +
    '¿Qué hacer? Comunicate con el paciente de inmediato. Si no responde, o si sabés que se cayó, acudí a su domicilio o llamá a emergencias (911).';

  try {
    const r = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: { 'api-key': process.env.BREVO_API_KEY, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        sender: { email: process.env.BREVO_SENDER_EMAIL, name: process.env.BREVO_SENDER_NAME || '🚨 Alerta MOON 🚨' },
        to: [{ email: to }],
        subject: process.env.BREVO_SUBJECT || 'Emergencia Detectada',
        htmlContent: html,
        textContent: texto
      })
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.message || ('Brevo respondió ' + r.status));
    return res.status(200).json({ ok: true, id: data.messageId || null });
  } catch (err) {
    ultimos.delete(to); // permitir reintento si falló
    console.error('MOON: error al mandar el mail', err.message);
    return res.status(502).json({ ok: false, error: err.message });
  }
};
