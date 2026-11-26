/* ==========================================================================
   MOON – Mensaje de voz de la llamada de emergencia (TwiML)

   Twilio lo pide cuando la persona atiende la llamada que crea
   api/llamada-emergencia.js. Las cuentas de prueba de Twilio no aceptan el
   mensaje "pegado" en el pedido (parámetro Twiml), solo un link (Url): por
   eso el mensaje se arma acá.

   Parámetros (en la URL): paciente, motivo ('caida' | 'vitales' | 'manual'), detalle
   No usa credenciales: solo devuelve el texto que se lee en la llamada.
   ========================================================================== */

function escaparXml(s) {
  return String(s || '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

function textoMensaje(paciente, motivo, detalle) {
  const nombre = paciente || 'el paciente';
  if (motivo === 'caida') {
    return `Atención. Esta es una alerta de emergencia de la pulsera MOON. Se detectó una posible caída de ${nombre}. Por favor, comuníquese con el paciente de inmediato.`;
  }
  if (motivo === 'vitales') {
    return `Atención. Esta es una alerta de emergencia de la pulsera MOON. ${nombre} tiene un valor crítico en ${detalle || 'sus signos vitales'}. Por favor, comuníquese con el paciente de inmediato.`;
  }
  return `Atención. ${nombre} pidió ayuda desde la pulsera MOON. Por favor, comuníquese con el paciente de inmediato.`;
}

module.exports = function handler(req, res) {
  const q = req.query || {};
  const paciente = String(q.paciente || '').slice(0, 60);
  const motivo = String(q.motivo || 'manual');
  const detalle = String(q.detalle || '').slice(0, 120);

  // El mensaje se repite 3 veces por si la persona tarda en atender / escuchar.
  const voz = '<Say language="es-MX">' + escaparXml(textoMensaje(paciente, motivo, detalle)) + '</Say><Pause length="1"/>';
  const twiml = '<?xml version="1.0" encoding="UTF-8"?><Response>' + voz + voz + voz + '</Response>';

  res.setHeader('Content-Type', 'text/xml; charset=utf-8');
  res.status(200).send(twiml);
};
