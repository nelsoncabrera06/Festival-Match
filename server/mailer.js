'use strict';

// Envío de emails con Resend (HTTP API).
//
// Por que Resend y no SMTP: la API HTTPS funciona igual desde Vercel y desde
// GitHub Actions, sin abrir puertos SMTP ni depender de un app password. El
// plan gratis alcanza para un newsletter chico.
//
// Configuracion:
//   RESEND_API_KEY     -> API key de resend.com
//   NEWSLETTER_FROM    -> remitente, por ejemplo "Festival Match <hola@dominio.com>"
//                         Para probar sin dominio: "onboarding@resend.dev"
//                         (solo entrega al email dueño de la cuenta).
//
// El logo va como adjunto inline (CID), no como URL remota: los clientes de
// correo bloquean imágenes externas y el header se veía roto. El HTML usa
// `<img src="cid:festival-match-logo">` y acá se adjunta el PNG en base64.
//
// El `List-Unsubscribe` viaja como header para que Gmail ofrezca la baja en un
// click; el endpoint POST /api/newsletter/unsubscribe lo acepta.

const fs = require('fs');
const path = require('path');

const RESEND_URL = 'https://api.resend.com/emails';
const LOGO_PATH = path.join(__dirname, 'assets', 'festival-match-logo.png');
const LOGO_CID = 'festival-match-logo';

function inlineLogoAttachment() {
  try {
    return {
      filename: 'festival-match-logo.png',
      content: fs.readFileSync(LOGO_PATH).toString('base64'),
      content_type: 'image/png',
      content_id: LOGO_CID,
    };
  } catch (error) {
    console.warn(`No se pudo adjuntar el logo del newsletter: ${error.message}`);
    return null;
  }
}

async function sendNewsletterEmail({
  to, subject, html, text, unsubscribeUrl, inlineLogo = true,
  fetchImpl = globalThis.fetch, env = process.env,
} = {}) {
  const apiKey = env.RESEND_API_KEY;
  if (!apiKey) throw new Error('Falta RESEND_API_KEY en el entorno.');
  if (!to) throw new Error('Falta el destinatario del email.');
  if (typeof fetchImpl !== 'function') throw new Error('No hay fetch disponible en este runtime.');

  const from = (env.NEWSLETTER_FROM || '').trim() || 'Festival Match <onboarding@resend.dev>';
  const headers = {};
  if (unsubscribeUrl) {
    headers['List-Unsubscribe'] = `<${unsubscribeUrl}>`;
    headers['List-Unsubscribe-Post'] = 'List-Unsubscribe=One-Click';
  }

  const attachment = inlineLogo ? inlineLogoAttachment() : null;
  const body = {
    from,
    to: [to],
    subject,
    html,
    text,
    ...(Object.keys(headers).length ? { headers } : {}),
    ...(attachment ? { attachments: [attachment] } : {}),
  };

  const response = await fetchImpl(RESEND_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });

  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    throw new Error(`Resend respondió ${response.status}: ${detail.slice(0, 300)}`);
  }

  try {
    return await response.json();
  } catch {
    return {};
  }
}

module.exports = { LOGO_CID, RESEND_URL, sendNewsletterEmail };
