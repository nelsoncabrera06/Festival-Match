/**
 * Festival Match - Server
 *
 * IMPORTANTE PARA FUTURAS SESIONES DE IA:
 * - Año actual: 2026
 * - Última actualización: 12 de Enero de 2026
 * - Los festivales deben buscarse para el año 2026 (o temporada actual)
 */

require('dotenv').config();
const axios = require('axios');
const crypto = require('crypto');
const path = require('path');
const fs = require('fs');
const os = require('os');

// Año actual, a nivel de modulo y no dentro de registerServer().
//
// Antes vivia adentro de registerServer() y se llenaba con fetchCurrentYear(),
// que consultaba worldtimeapi.org. Eso rompia: initServices() (que esta a nivel
// de modulo) la llamaba y no la tenia en scope -> ReferenceError. No se notaba
// en produccion porque en Vercel initServices() nunca corre, solo en `npm start`.
//
// Y la API ya no responde (esta caida desde 2025, ver AGENTS.md paso 6), asi
// que se fue la llamada de red: para lo que usa la app, el reloj del sistema
// alcanza y queda una dependencia menos.
let currentYear = new Date().getFullYear();

// IP local de la maquina, para el banner de arranque en dev. Tarnbien a nivel de
// modulo por el mismo motivo que currentYear: initServices() la llama, y vive
// afuera de registerServer().
function getLocalIP() {
  const interfaces = os.networkInterfaces();
  for (const name of Object.keys(interfaces)) {
    for (const iface of interfaces[name]) {
      // Buscar IPv4 que no sea localhost
      if (iface.family === 'IPv4' && !iface.internal) {
        return iface.address;
      }
    }
  }
  return null;
}
// El catalogo de festivales vive en la tabla `festivals` de Postgres, no en un
// JSON. El por que y el historial estan en migrations/002_festivals.sql.
//
// Que se gana y que se pierde:
//
// Se gana que el panel de admin puede escribir. Con el JSON, PUT y DELETE de
//   /api/admin/festivals/:id y el approve de sugerencias hacian
//   fs.writeFileSync, que en Vercel falla con EROFS (el filesystem es read-only)
//   y devuelve 500 "Error al guardar". Ademas habia dos fuentes de verdad:
//   getFestivals() devolvia el array capturado por require() al arrancar, mient
//   ras GET /api/admin/festivals releia el archivo. Una edicion se veia en el
//   panel y no en el matching hasta reiniciar el proceso.
//
// Se pierde que el catalogo se edite editando un archivo. server/festivals.json
//   sigue siendo la fuente editable y la entrada de
//   scripts/generate-festivals-migration.js, pero tocarlo ya no cambia la app:
//   hay que regenerar el seed y aplicarlo con psql.
//
// NOTA: getFestivals() ya no existe como funcion. Los 4 callers ahora usan
// db.getFestivals(), que es async: /api/user/festivals, /api/demo/festivals,
// /api/festivals y /api/artist-events/:artistName, que usa
// findArtistInFestivals(). Los tres primeros ya estaban dentro de un try/catch;
// al cuarto hubo que agregarselo. findArtistInFestivals() recibio el catalogo
// como parametro en vez de llamar a la DB por su cuenta: su unico caller ya lo
// tiene en la mano, y con un pool de max: 1 dos queries al mismo catalogo en un
// request es trabajo de sobra.

// Base de datos y autenticacion
const db = require('./db');
const auth = require('./auth');
const { buildRolloverReport } = require('./rolloverReport');
const { extractFromFlyer } = require('./lineupExtractor');
const { loadOpenRouterCatalog } = require('./aiModels');
const {
  getAdminAiState, getAiConfig, resetAiConfig, saveAiConfig,
} = require('./aiSettings');
const { uploadFlyer } = require('./supabaseStorage');
const {
  buildNewsletter, renderUnsubscribePage, unsubscribeUrlFor, verifyUnsubscribeToken,
} = require('./newsletter');
const { LOGO_CID, sendNewsletterEmail } = require('./mailer');
const bcrypt = require('bcryptjs');
const SALT_ROUNDS = 10;

//const PORT = process.env.PORT || 3002;
const PORT = process.env.PORT || 8080;

const SPOTIFY_AUTH_URL = 'https://accounts.spotify.com/authorize';
const SPOTIFY_TOKEN_URL = 'https://accounts.spotify.com/api/token';
const SPOTIFY_TOP_ARTISTS_URL = 'https://api.spotify.com/v1/me/top/artists';
const SPOTIFY_SCOPES = 'user-top-read';

function getSpotifyConfig() {
  return {
    clientId: process.env.SPOTIFY_CLIENT_ID,
    clientSecret: process.env.SPOTIFY_CLIENT_SECRET,
    redirectUri: process.env.SPOTIFY_REDIRECT_URI,
    tokenKey: process.env.SPOTIFY_TOKEN_ENCRYPTION_KEY,
  };
}

function getSpotifyEncryptionKey() {
  const key = Buffer.from(getSpotifyConfig().tokenKey || '', 'base64');
  if (key.length !== 32) {
    throw new Error('SPOTIFY_TOKEN_ENCRYPTION_KEY debe ser una clave base64 de 32 bytes');
  }
  return key;
}

function encryptSpotifyToken(token) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getSpotifyEncryptionKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  return [iv, cipher.getAuthTag(), ciphertext].map(part => part.toString('base64url')).join('.');
}

function decryptSpotifyToken(encryptedToken) {
  const parts = encryptedToken.split('.');
  if (parts.length !== 3) throw new Error('Refresh token de Spotify inválido');
  const [iv, authTag, ciphertext] = parts.map(part => Buffer.from(part, 'base64url'));
  if (iv.length !== 12 || authTag.length !== 16 || ciphertext.length === 0) {
    throw new Error('Refresh token de Spotify inválido');
  }
  const decipher = crypto.createDecipheriv('aes-256-gcm', getSpotifyEncryptionKey(), iv);
  decipher.setAuthTag(authTag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
}

function spotifyOAuthCookieOptions() {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production' || process.env.VERCEL === '1',
    sameSite: 'lax',
    maxAge: 10 * 60 * 1000,
    path: '/auth/spotify',
  };
}

/**
 * Registra todas las rutas (auth, API y admin) sobre la app de Express que recibe.
 *
 * Por que NO se registra nada al importar este modulo: la app se crea en app.js,
 * que es el entrypoint que Vercel detecta. Vercel exige que ese archivo importe
 * `express` y exporte la app (ver el comentario en app.js). Este modulo solo
 * aporta las rutas y los servicios, y los engancha a la app que le pasen.
 */
function registerServer(app) {

  // Helper para leer/escribir el modelo de IA en app_settings. Usa el pool de
  // db (serverless) y se comparte entre el tab IA y "Extraer flyer".
  const aiSettingsQuery = (sql, params) => db.pool.query(sql, params);

  // ==========================================
  // PAGINA PRINCIPAL
  // ==========================================
  // index.html no se sirve desde acá: en local lo resuelve express.static
  // (sirve index.html por defecto en '/') y en producción lo sirve el CDN de
  // Vercel desde public/. La ruta SPA de deep links sí la atiende el catch-all
  // al final del archivo.

  // ==========================================
  // GOOGLE OAUTH
  // ==========================================

  // Iniciar login con Google
  app.get('/auth/google', (req, res) => {
    const authUrl = auth.getAuthUrl();
    res.redirect(authUrl);
  });

  // Callback de Google OAuth
  app.get('/auth/google/callback', async (req, res) => {
    const { code, error } = req.query;

    if (error) {
      return res.redirect('/?error=' + error);
    }

    try {
      const { user, sessionId } = await auth.handleCallback(code);

      // Establecer cookie de sesion
      res.cookie('session', sessionId, {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        maxAge: 7 * 24 * 60 * 60 * 1000, // 7 dias
        sameSite: 'lax',
      });

      res.redirect('/?auth=success');
    } catch (err) {
      console.error('Error en Google callback:', err);
      console.error('Stack:', err.stack);
      res.redirect('/?error=auth_failed');
    }
  });

  // Obtener usuario actual
  app.get('/auth/me', auth.optionalAuth, (req, res) => {
    if (!req.user) {
      return res.json({ user: null });
    }

    res.json({
      user: {
        id: req.user.id,
        email: req.user.email,
        name: req.user.name,
      },
    });
  });

  // Cerrar sesion
  app.post('/auth/logout', async (req, res) => {
    const sessionId = req.cookies?.session;
    await auth.logout(sessionId);
    res.clearCookie('session');
    res.json({ success: true });
  });

  // ==========================================
  // REGISTRO Y LOGIN CON EMAIL/PASSWORD
  // ==========================================

  // Registrar nuevo usuario
  app.post('/auth/register', async (req, res) => {
    const { email, password, name } = req.body;

    // Validaciones
    if (!email || !email.trim()) {
      return res.status(400).json({ error: 'Email requerido' });
    }
    if (!password || password.length < 6) {
      return res.status(400).json({ error: 'La contraseña debe tener al menos 6 caracteres' });
    }

    // Validar formato de email
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(email)) {
      return res.status(400).json({ error: 'Email inválido' });
    }

    try {
      const result = await db.registerUser(email, password, name);

      if (result.error) {
        return res.status(400).json({ error: result.error });
      }

      // Crear sesión automáticamente después del registro
      const sessionId = await db.createSession(result.user.id);

      res.cookie('session', sessionId, {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        maxAge: 7 * 24 * 60 * 60 * 1000, // 7 dias
        sameSite: 'lax',
      });

      res.status(201).json({
        success: true,
        user: {
          id: result.user.id,
          email: result.user.email,
          name: result.user.name,
        }
      });
    } catch (err) {
      console.error('Error en registro:', err);
      res.status(500).json({ error: 'Error al registrar usuario' });
    }
  });

  // Login con email/password
  app.post('/auth/login', async (req, res) => {
    const { email, password } = req.body;

    if (!email || !password) {
      return res.status(400).json({ error: 'Email y contraseña requeridos' });
    }

    try {
      const result = await db.loginUser(email, password);

      if (result.error) {
        return res.status(401).json({ error: result.error });
      }

      // Crear sesión
      const sessionId = await db.createSession(result.user.id);

      res.cookie('session', sessionId, {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        maxAge: 7 * 24 * 60 * 60 * 1000, // 7 dias
        sameSite: 'lax',
      });

      res.json({
        success: true,
        user: {
          id: result.user.id,
          email: result.user.email,
          name: result.user.name,
        }
      });
    } catch (err) {
      console.error('Error en login:', err);
      res.status(500).json({ error: 'Error al iniciar sesión' });
    }
  });

  // ==========================================
  // PREFERENCIAS DE USUARIO
  // ==========================================

  // Obtener artistas del usuario
  app.get('/api/user/artists', auth.requireAuth, async (req, res) => {
    const artists = await db.getUserArtists(req.user.id);
    res.json({ artists });
  });

  // Anadir artista
  app.post('/api/user/artists', auth.requireAuth, async (req, res) => {
    const { artistName, musicbrainzId } = req.body;

    if (!artistName || artistName.trim().length === 0) {
      return res.status(400).json({ error: 'Nombre de artista requerido' });
    }

    const artist = await db.addUserArtist(req.user.id, artistName, musicbrainzId);

    if (!artist) {
      return res.status(409).json({ error: 'Artista ya existe' });
    }

    res.status(201).json({ artist });
  });

  // Eliminar artista
  app.delete('/api/user/artists/:id', auth.requireAuth, async (req, res) => {
    const artistId = parseInt(req.params.id);
    const removed = await db.removeUserArtist(req.user.id, artistId);

    if (!removed) {
      return res.status(404).json({ error: 'Artista no encontrado' });
    }

    res.json({ success: true });
  });

  // Obtener generos disponibles
  app.get('/api/genres', (req, res) => {
    res.json({ genres: db.getAvailableGenres() });
  });

  // Obtener generos del usuario
  app.get('/api/user/genres', auth.requireAuth, async (req, res) => {
    const genres = await db.getUserGenres(req.user.id);
    res.json({ genres });
  });

  // Anadir genero
  app.post('/api/user/genres', auth.requireAuth, async (req, res) => {
    const { genre } = req.body;

    if (!genre || genre.trim().length === 0) {
      return res.status(400).json({ error: 'Genero requerido' });
    }

    const result = await db.addUserGenre(req.user.id, genre);

    if (!result) {
      return res.status(409).json({ error: 'Genero ya existe' });
    }

    res.status(201).json({ genre: result });
  });

  // Eliminar genero
  app.delete('/api/user/genres/:id', auth.requireAuth, async (req, res) => {
    const genreId = parseInt(req.params.id);
    const removed = await db.removeUserGenre(req.user.id, genreId);

    if (!removed) {
      return res.status(404).json({ error: 'Genero no encontrado' });
    }

    res.json({ success: true });
  });

  // ==========================================
  // CUENTA DE USUARIO
  // ==========================================

  // Eliminar la propia cuenta
  app.delete('/api/user/account', auth.requireAuth, async (req, res) => {
    try {
      const sessionId = req.cookies?.session;
      const userId = req.user.id;

      if (sessionId) {
        await auth.logout(sessionId);
      }
      res.clearCookie('session');

      await db.deleteUser(userId);

      res.json({ success: true });
    } catch (err) {
      console.error('Error eliminando cuenta propia:', err);
      res.status(500).json({ error: 'Error al eliminar la cuenta' });
    }
  });

  // ==========================================
  // FESTIVALES FAVORITOS
  // ==========================================

  // Obtener festivales favoritos del usuario
  app.get('/api/user/favorite-festivals', auth.requireAuth, async (req, res) => {
    const favorites = await db.getUserFavoriteFestivals(req.user.id);
    res.json({ festivals: favorites });
  });

  // Agregar festival a favoritos
  app.post('/api/user/favorite-festivals', auth.requireAuth, async (req, res) => {
    const { festivalId } = req.body;

    if (!festivalId || festivalId.trim().length === 0) {
      return res.status(400).json({ error: 'ID de festival requerido' });
    }

    const result = await db.addUserFestival(req.user.id, festivalId);

    if (!result) {
      return res.status(409).json({ error: 'Festival ya está en favoritos' });
    }

    res.status(201).json({ festival: result });
  });

  // Eliminar festival de favoritos
  app.delete('/api/user/favorite-festivals/:festivalId', auth.requireAuth, async (req, res) => {
    const festivalId = req.params.festivalId;
    const removed = await db.removeUserFestival(req.user.id, festivalId);

    if (!removed) {
      return res.status(404).json({ error: 'Festival no encontrado en favoritos' });
    }

    res.json({ success: true });
  });

  // ==========================================
  // LAST.FM USERNAME
  // ==========================================

  // Obtener username de Last.fm guardado
  app.get('/api/user/lastfm-username', auth.requireAuth, async (req, res) => {
    const username = await db.getLastfmUsername(req.user.id);
    res.json({ username });
  });

  // Guardar username de Last.fm
  app.post('/api/user/lastfm-username', auth.requireAuth, async (req, res) => {
    const { username } = req.body;

    // Permitir null/vacío para "desconectar"
    const cleanUsername = username?.trim() || null;

    await db.setLastfmUsername(req.user.id, cleanUsername);
    res.json({ success: true, username: cleanUsername });
  });

  // ==========================================
  // SUGERENCIAS DE FESTIVALES
  // ==========================================

  // Enviar sugerencia de festival (no requiere auth, pero guarda user si está logueado)
  app.post('/api/festival-suggestions', async (req, res) => {
    const { festivalName, country, city, datesInfo, website } = req.body;

    // Validaciones
    if (!festivalName || festivalName.trim().length === 0) {
      return res.status(400).json({ error: 'Nombre del festival requerido' });
    }
    if (!country || country.trim().length === 0) {
      return res.status(400).json({ error: 'País requerido' });
    }
    if (!city || city.trim().length === 0) {
      return res.status(400).json({ error: 'Ciudad requerida' });
    }

    // Obtener user_id si está logueado (opcional)
    let userId = null;
    const sessionId = req.cookies?.session;
    if (sessionId) {
      const session = await db.getSession(sessionId);
      if (session) {
        userId = session.user_id;
      }
    }

    try {
      const suggestion = await db.createFestivalSuggestion({
        userId,
        festivalName,
        country,
        city,
        datesInfo,
        website
      });

      res.status(201).json({ success: true, suggestion });
    } catch (err) {
      console.error('Error creating festival suggestion:', err);
      res.status(500).json({ error: 'Error al guardar la sugerencia' });
    }
  });

  // ==========================================
  // ADMIN - Gestion de Sugerencias
  // ==========================================

  // Middleware para verificar si es admin (async)
  const requireAdmin = async (req, res, next) => {
    if (!req.user || !await db.isAdmin(req.user.id)) {
      return res.status(403).json({ error: 'Acceso denegado. Se requiere rol de admin.' });
    }
    next();
  };

  // Obtener rol del usuario actual
  app.get('/api/user/role', auth.requireAuth, async (req, res) => {
    const role = await db.getUserRole(req.user.id);
    const isAdmin = await db.isAdmin(req.user.id);
    const isDev = await db.isDev(req.user.id);
    res.json({ role, isAdmin, isDev });
  });

  // Obtener todas las sugerencias (solo admin)
  app.get('/api/admin/suggestions', auth.requireAuth, requireAdmin, async (req, res) => {
    const status = req.query.status || null; // 'pending', 'approved', 'rejected', o null para todas
    const suggestions = await db.getFestivalSuggestions(status);
    res.json({ suggestions });
  });

  // Contadores para los tabs del panel admin. Endpoint aparte del listado para
  // que el badge se pueda pintar al abrir el panel sin traer usuarios ni
  // sugerencias completas.
  app.get('/api/admin/counts', auth.requireAuth, requireAdmin, async (req, res) => {
    try {
      res.json(await db.getAdminCounts());
    } catch (err) {
      console.error('Error contando usuarios y sugerencias:', err.message);
      res.status(500).json({ error: 'Error al contar usuarios y sugerencias' });
    }
  });

  // Aprobar sugerencia - auto-agrega a la tabla festivals
  app.post('/api/admin/suggestions/:id/approve', auth.requireAuth, requireAdmin, async (req, res) => {
    try {
      const suggestionId = parseInt(req.params.id);
      const suggestion = await db.getSuggestionById(suggestionId);

      if (!suggestion) {
        return res.status(404).json({ error: 'Sugerencia no encontrada' });
      }

      // Verificar si el festival ya existe (por nombre, case-insensitive)
      const existing = await db.pool.query(
        'SELECT id FROM festivals WHERE LOWER(name) = LOWER($1)',
        [suggestion.festival_name]
      );

      if (existing.rows.length > 0) {
        // Ya existe: eliminar la sugerencia
        await db.deleteSuggestion(suggestionId);
        return res.json({
          success: true,
          alreadyExists: true,
          message: 'Este festival ya estaba en la lista. Sugerencia eliminada.'
        });
      }

      // Mapeo de codigos de pais a nombres
      const countryNames = {
        'US': 'Estados Unidos', 'AR': 'Argentina', 'BR': 'Brasil', 'CL': 'Chile',
        'CO': 'Colombia', 'MX': 'Mexico', 'ES': 'Espana', 'DE': 'Alemania',
        'BE': 'Belgica', 'DK': 'Dinamarca', 'FI': 'Finlandia', 'GB': 'Reino Unido',
        'HR': 'Croacia', 'HU': 'Hungria', 'NL': 'Paises Bajos', 'PL': 'Polonia',
        'PT': 'Portugal', 'FR': 'Francia', 'IT': 'Italia', 'SE': 'Suecia',
        'NO': 'Noruega', 'AT': 'Austria', 'CH': 'Suiza', 'CZ': 'Republica Checa',
        'RS': 'Serbia', 'OTHER': 'Otro'
      };

      // Crear nuevo festival
      const newFestival = await db.createFestival({
        id: suggestion.festival_name.toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, ''),
        name: suggestion.festival_name,
        city: suggestion.city,
        location: `${suggestion.city}, ${countryNames[suggestion.country] || suggestion.country}`,
        country: suggestion.country,
        dates: suggestion.dates_info || 'TBA',
        website: suggestion.website || '',
        lineupStatus: 'unannounced',
        lineup: []
      });

      if (!newFestival) {
        return res.status(500).json({ error: 'Error al guardar el festival' });
      }

      // Actualizar status en DB
      await db.updateSuggestionStatus(suggestionId, 'approved');

      res.json({
        success: true,
        alreadyExists: false,
        message: 'Festival agregado a la lista!',
        festival: newFestival
      });
    } catch (err) {
      console.error('Error aprobando sugerencia:', err.message);
      res.status(500).json({ error: 'Error al guardar el festival' });
    }
  });

  // Rechazar sugerencia
  app.post('/api/admin/suggestions/:id/reject', auth.requireAuth, requireAdmin, async (req, res) => {
    const suggestionId = parseInt(req.params.id);
    const updated = await db.updateSuggestionStatus(suggestionId, 'rejected');

    if (!updated) {
      return res.status(404).json({ error: 'Sugerencia no encontrada' });
    }

    res.json({ success: true });
  });

  // ==========================================
  // ADMIN - Gestion de Festivales
  // ==========================================

  // Obtener todos los festivales (admin)
  //
  // Devuelve TODOS los festivales, sin filtro de region: el panel admin
  // necesita ver el catalogo completo para poder editar cualquiera.
  app.get('/api/admin/festivals', auth.requireAuth, requireAdmin, async (req, res) => {
    try {
      const festivalsData = await db.getAdminFestivals();
      res.json({ festivals: festivalsData });
    } catch (err) {
      console.error('Error leyendo festivales:', err.message);
      res.status(500).json({ error: 'Error al leer festivales' });
    }
  });

  // Actualizar festival (admin)
  app.put('/api/admin/festivals/:id', auth.requireAuth, requireAdmin, async (req, res) => {
    const festivalId = req.params.id;
    const updates = { ...req.body };

    if (Object.prototype.hasOwnProperty.call(updates, 'lineupSourceUrl')) {
      const value = typeof updates.lineupSourceUrl === 'string'
        ? updates.lineupSourceUrl.trim()
        : '';
      if (!value) {
        updates.lineupSourceUrl = null;
      } else {
        try {
          const parsed = new URL(value);
          if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) {
            return res.status(400).json({ error: 'La fuente debe ser una URL HTTP/HTTPS válida' });
          }
          updates.lineupSourceUrl = parsed.toString();
        } catch {
          return res.status(400).json({ error: 'La fuente debe ser una URL HTTP/HTTPS válida' });
        }
      }
    }

    // Instagram: mismo criterio que la fuente del lineup (URL HTTP/HTTPS, sin
    // credenciales). Vacío borra el enlace: la ficha deja de mostrarlo.
    if (Object.prototype.hasOwnProperty.call(updates, 'instagram')) {
      const value = typeof updates.instagram === 'string' ? updates.instagram.trim() : '';
      if (!value) {
        updates.instagram = null;
      } else {
        try {
          const parsed = new URL(value);
          if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) {
            return res.status(400).json({ error: 'El Instagram debe ser una URL HTTP/HTTPS válida' });
          }
          updates.instagram = parsed.toString();
        } catch {
          return res.status(400).json({ error: 'El Instagram debe ser una URL HTTP/HTTPS válida' });
        }
      }
    }

    // Flyer confirmado: URL HTTP/HTTPS sin credenciales. Vacío = borra el cartel
    // y la ficha deja de mostrarlo (mismo criterio que Instagram).
    if (Object.prototype.hasOwnProperty.call(updates, 'flyer')) {
      const value = typeof updates.flyer === 'string' ? updates.flyer.trim() : '';
      if (!value) {
        updates.flyer = null;
      } else {
        try {
          const parsed = new URL(value);
          if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) {
            return res.status(400).json({ error: 'El flyer debe ser una URL HTTP/HTTPS válida' });
          }
          updates.flyer = parsed.toString();
        } catch {
          return res.status(400).json({ error: 'El flyer debe ser una URL HTTP/HTTPS válida' });
        }
      }
    }

    // Ancho del flyer: 0-100 (%) o null = tamaño por defecto.
    if (Object.prototype.hasOwnProperty.call(updates, 'flyerWidth')) {
      if (updates.flyerWidth === null || updates.flyerWidth === '') {
        updates.flyerWidth = null;
      } else {
        const width = Number(updates.flyerWidth);
        if (!Number.isInteger(width) || width < 0 || width > 100) {
          return res.status(400).json({ error: 'El tamaño del flyer debe ser un entero entre 0 y 100' });
        }
        updates.flyerWidth = width;
      }
    }

    try {
      // El whitelist de campos vive en db.updateFestival (UPDATABLE_FESTIVAL_FIELDS),
      // junto con la query: asi no puede quedar desincronizado con las columnas.
      const festival = await db.updateFestival(festivalId, updates);

      if (!festival) {
        return res.status(404).json({ error: 'Festival no encontrado' });
      }

      res.json({ success: true, festival });
    } catch (err) {
      // 23514 = check_violation: lineup_status con un valor fuera de los 4
      // permitidos. No es un 500 generico, es un dato invalido del formulario.
      if (err.code === '23514') {
        return res.status(400).json({ error: 'lineupStatus invalido' });
      }
      console.error('Error actualizando festival:', err.message);
      res.status(500).json({ error: 'Error al actualizar festival' });
    }
  });

  // Eliminar festival (admin)
  app.delete('/api/admin/festivals/:id', auth.requireAuth, requireAdmin, async (req, res) => {
    const festivalId = req.params.id;

    try {
      const deleted = await db.deleteFestival(festivalId);

      if (!deleted) {
        return res.status(404).json({ error: 'Festival no encontrado' });
      }

      res.json({ success: true, deleted });
    } catch (err) {
      console.error('Error eliminando festival:', err.message);
      res.status(500).json({ error: 'Error al eliminar festival' });
    }
  });

  // ==========================================
  // ADMIN - Candidatas a flyer (radar)
  // ==========================================
  //
  // El barrido detecta imágenes que podrían ser el cartel de la edición. El
  // admin confirma una y recién ahí se escribe festivals.flyer.

  app.get('/api/admin/flyer-candidates', auth.requireAuth, requireAdmin, async (req, res) => {
    try {
      if (req.query.counts === '1') {
        const counts = await db.getFlyerCandidateCounts();
        return res.json({ counts });
      }

      const status = typeof req.query.status === 'string' ? req.query.status : 'suggested';
      if (status && !['suggested', 'confirmed', 'dismissed'].includes(status)) {
        return res.status(400).json({ error: 'status inválido' });
      }

      const [candidates, counts] = await Promise.all([
        db.getFlyerCandidates(status || null),
        db.getFlyerCandidateCounts(),
      ]);
      res.json({ candidates, counts });
    } catch (err) {
      console.error('Error leyendo candidatas a flyer:', err.message);
      res.status(500).json({ error: 'Error al leer candidatas a flyer' });
    }
  });

  app.post('/api/admin/flyer-candidates/:id/confirm', auth.requireAuth, requireAdmin, async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'id inválido' });
    }
    try {
      const result = await db.confirmFlyerCandidate(id);
      res.json({ success: true, ...result });
    } catch (err) {
      const status = err.statusCode || 500;
      if (status >= 500) console.error('Error confirmando candidata a flyer:', err.message);
      res.status(status).json({ error: err.message || 'Error al confirmar la candidata' });
    }
  });

  app.post('/api/admin/flyer-candidates/:id/dismiss', auth.requireAuth, requireAdmin, async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'id inválido' });
    }
    try {
      const result = await db.dismissFlyerCandidate(id);
      if (!result) {
        return res.status(404).json({ error: 'Candidata no encontrada o ya revisada' });
      }
      res.json({ success: true, candidate: result });
    } catch (err) {
      console.error('Error descartando candidata a flyer:', err.message);
      res.status(500).json({ error: 'Error al descartar la candidata' });
    }
  });

  // Subir una imagen de flyer desde la PC del admin (multipart binario).
  //
  // La imagen NO se guarda en el filesystem de Vercel: se sube a Supabase
  // Storage (bucket público `festival-flyers`) y en `festivals.flyer` queda la
  // URL pública. El parser `express.raw` está en app.js.
  app.post('/api/admin/flyer-upload', auth.requireAuth, requireAdmin, async (req, res) => {
    const festivalId = typeof req.query.festival === 'string' ? req.query.festival.trim() : '';
    if (!festivalId) {
      return res.status(400).json({ error: 'Falta el festival (?festival=<id>)' });
    }
    if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
      return res.status(400).json({ error: 'No se recibió ninguna imagen.' });
    }

    try {
      const festival = await db.getFestivalById(festivalId);
      if (!festival) {
        return res.status(404).json({ error: 'Festival no encontrado' });
      }

      const uploaded = await uploadFlyer({
        festivalId,
        buffer: req.body,
        contentType: req.headers['content-type'] || '',
      });
      const updated = await db.updateFestival(festivalId, { flyer: uploaded.url });

      res.json({ success: true, flyer: uploaded.url, path: uploaded.path, festival: updated });
    } catch (err) {
      const validation = /Formato|5 MB|vacía|Falta SUPABASE|No se recibió/.test(err.message);
      console.error('Error subiendo flyer:', err.message);
      res.status(validation ? 400 : 500).json({ error: err.message || 'Error al subir el flyer' });
    }
  });

  // Extraer el lineup desde el flyer confirmado (visión).
  //
  // Requiere que el festival ya tenga `flyer` (confirmado desde el tab Flyers).
  // El modelo devuelve la misma estructura que el extractor de texto y el
  // resultado se guarda como una propuesta `pending` normal: NO publica nada.
  // El admin la revisa en "Propuestas de lineup".
  app.post('/api/admin/festivals/:id/extract-flyer-lineup', auth.requireAuth, requireAdmin, async (req, res) => {
    const festivalId = req.params.id;
    try {
      const festival = await db.getFestivalById(festivalId);
      if (!festival) {
        return res.status(404).json({ error: 'Festival no encontrado' });
      }
      if (!festival.flyer) {
        return res.status(400).json({ error: 'El festival no tiene un flyer confirmado.' });
      }

      const aiConfig = await getAiConfig(aiSettingsQuery, { env: process.env });
      const result = await extractFromFlyer({
        festival,
        imageUrl: festival.flyer,
        apiKey: process.env.OPENROUTER_API_KEY,
        model: aiConfig.model,
        pricing: aiConfig.pricing || undefined,
      });

      if (!result.ok) {
        return res.status(422).json({
          error: result.errors.join(' ') || 'No se pudo extraer el lineup del flyer.',
          errors: result.errors,
          warnings: result.warnings,
        });
      }

      // Si el flyer ya coincide con el catálogo no hay nada que revisar. Se
      // evita crear una propuesta vacía que solo agregaría ruido al panel.
      if (result.unchanged) {
        return res.json({
          success: true,
          unchanged: true,
          artistsCount: result.proposal.artists.length,
          lineupStatus: result.proposal.lineupStatus,
          confidence: result.proposal.confidence,
          usage: result.usage,
          warnings: result.warnings,
        });
      }

      const saved = await db.createLineupProposal(result.record);
      if (!saved) {
        const existing = await db.getLineupProposalByHash(result.record.festivalId, result.record.seenHash);
        return res.status(409).json({
          error: `Ya hay una propuesta revisada para este flyer${existing ? ` (${existing.review_status})` : ''}. Si querés volver a extraer, cambiá el flyer por otra imagen.`,
          proposalId: existing ? existing.id : null,
        });
      }

      res.json({
        success: true,
        proposal: saved,
        proposalId: saved.id,
        artistsCount: saved.artists_count,
        lineupStatus: saved.lineup_status,
        confidence: saved.confidence === null ? null : Number(saved.confidence),
        usage: result.usage,
        warnings: result.warnings,
      });
    } catch (err) {
      console.error('Error extrayendo lineup del flyer:', err.message);
      res.status(500).json({ error: err.message || 'Error al extraer el lineup del flyer' });
    }
  });

  // Rollover de festivales vencidos (admin)
  //
  // POST /api/admin/lineup-rollover?dry=1 -> devuelve { report, items } sin escribir
  // POST /api/admin/lineup-rollover       -> rota en la DB y devuelve { report, items }
  app.post('/api/admin/lineup-rollover', auth.requireAuth, requireAdmin, async (req, res) => {
    try {
      const isDry = req.query.dry === '1' || req.query.dry === 'true';
      const result = await buildRolloverReport({ apply: !isDry });
      res.json({
        report: result.markdown,
        items: isDry ? result.candidatos : result.rotados,
        ...result,
      });
    } catch (err) {
      console.error('Error en lineup-rollover:', err.message);
      res.status(500).json({ error: 'Error al procesar el rollover de festivales' });
    }
  });

  // ==========================================
  // ADMIN - Propuestas del radar de lineups (fase 4, paso 15)
  // ==========================================
  //
  // El extractor nunca escribe en `festivals`: deja propuestas en
  // `lineup_proposals` y estas rutas son la única vía para publicarlas. La
  // aprobación corre en una transacción en db.approveLineupProposal.
  const PROPOSAL_STATUSES = new Set(['pending', 'approved', 'rejected', 'superseded']);

  const proposalReviewer = (req) => (req.user && (req.user.email || String(req.user.id))) || 'admin';

  const sendProposalError = (res, err, fallbackMessage) => {
    if (err.proposalCode) {
      return res.status(err.statusCode || 409).json({ error: err.message, code: err.proposalCode });
    }
    console.error(`${fallbackMessage}:`, err.message);
    return res.status(500).json({ error: fallbackMessage });
  };

  app.get('/api/admin/lineup-proposals', auth.requireAuth, requireAdmin, async (req, res) => {
    const requested = req.query.status;
    const status = requested === undefined || requested === '' || requested === 'all'
      ? null
      : String(requested);

    if (status !== null && !PROPOSAL_STATUSES.has(status)) {
      return res.status(400).json({ error: 'status inválido' });
    }

    // `?counts=1` devuelve solo los contadores por estado. Lo usa el badge del
    // tab "Propuestas de lineup", que necesita el número de pendientes al abrir
    // el panel sin pagar el costo de traer las propuestas completas.
    const countsOnly = req.query.counts === '1' || req.query.counts === 'true';

    try {
      const counts = await db.getLineupProposalCounts();
      if (countsOnly) {
        return res.json({ counts });
      }

      const proposals = await db.getLineupProposals(status);
      res.json({ proposals, counts });
    } catch (err) {
      // 42P01 = undefined_table: falta aplicar la 019 en un entorno local.
      if (err.code === '42P01') {
        return res.status(503).json({
          error: 'Falta aplicar migrations/019_lineup_proposals.sql en la base.',
          code: 'PROPOSALS_TABLE_MISSING',
        });
      }
      console.error('Error leyendo propuestas de lineup:', err.message);
      res.status(500).json({ error: 'Error al leer las propuestas de lineup' });
    }
  });

  app.post('/api/admin/lineup-proposals/:id/approve', auth.requireAuth, requireAdmin, async (req, res) => {
    const proposalId = Number(req.params.id);
    if (!Number.isInteger(proposalId) || proposalId < 1) {
      return res.status(400).json({ error: 'id de propuesta inválido' });
    }

    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const artists = Array.isArray(body.artists) ? body.artists : null;
    if (artists && artists.some((artist) => typeof artist !== 'string')) {
      return res.status(400).json({ error: 'artists debe ser una lista de nombres' });
    }

    try {
      const result = await db.approveLineupProposal(proposalId, {
        reviewedBy: proposalReviewer(req),
        applyDates: body.applyDates === true,
        artists,
      });
      res.json({ success: true, ...result });
    } catch (err) {
      sendProposalError(res, err, 'Error al aprobar la propuesta de lineup');
    }
  });

  app.post('/api/admin/lineup-proposals/:id/reject', auth.requireAuth, requireAdmin, async (req, res) => {
    const proposalId = Number(req.params.id);
    if (!Number.isInteger(proposalId) || proposalId < 1) {
      return res.status(400).json({ error: 'id de propuesta inválido' });
    }

    try {
      const proposal = await db.rejectLineupProposal(proposalId, {
        reviewedBy: proposalReviewer(req),
      });
      res.json({ success: true, proposal });
    } catch (err) {
      sendProposalError(res, err, 'Error al rechazar la propuesta de lineup');
    }
  });

  // ==========================================
  // ADMIN - Propuestas de datos de festival (paso 18/19)
  // ==========================================
  // Detectadas por el radar en la web oficial. Aprobar es la única vía por la
  // que el radar puede cambiar `festivals.dates`/`lineup_status`.

  app.get('/api/admin/festival-fact-proposals', auth.requireAuth, requireAdmin, async (req, res) => {
    const requested = req.query.status;
    const status = requested === undefined || requested === '' || requested === 'all'
      ? null
      : String(requested);

    if (status !== null && !PROPOSAL_STATUSES.has(status)) {
      return res.status(400).json({ error: 'status inválido' });
    }

    try {
      const [proposals, counts] = await Promise.all([
        db.getFestivalFactProposals(status),
        db.getFestivalFactProposalCounts(),
      ]);
      res.json({ proposals, counts });
    } catch (err) {
      if (err.code === '42P01') {
        return res.status(503).json({
          error: 'Falta aplicar migrations/021_festival_fact_proposals.sql en la base.',
          code: 'FACT_PROPOSALS_TABLE_MISSING',
        });
      }
      console.error('Error leyendo propuestas de datos de festival:', err.message);
      res.status(500).json({ error: 'Error al leer las propuestas de datos' });
    }
  });

  app.post('/api/admin/festival-fact-proposals/:id/approve', auth.requireAuth, requireAdmin, async (req, res) => {
    const proposalId = Number(req.params.id);
    if (!Number.isInteger(proposalId) || proposalId < 1) {
      return res.status(400).json({ error: 'id de propuesta inválido' });
    }

    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const dates = typeof body.dates === 'string' ? body.dates.trim() : null;
    const lineupStatus = typeof body.lineupStatus === 'string' ? body.lineupStatus.trim() : null;
    if (dates === '') return res.status(400).json({ error: 'Las fechas no pueden estar vacías' });
    if (lineupStatus && !['confirmed', 'partial', 'unannounced', 'hiatus'].includes(lineupStatus)) {
      return res.status(400).json({ error: 'lineupStatus inválido' });
    }

    try {
      const result = await db.approveFestivalFactProposal(proposalId, {
        reviewedBy: proposalReviewer(req),
        dates: dates || null,
        lineupStatus: lineupStatus || null,
      });
      res.json({ success: true, ...result });
    } catch (err) {
      sendProposalError(res, err, 'Error al aprobar la propuesta de datos');
    }
  });

  app.post('/api/admin/festival-fact-proposals/:id/reject', auth.requireAuth, requireAdmin, async (req, res) => {
    const proposalId = Number(req.params.id);
    if (!Number.isInteger(proposalId) || proposalId < 1) {
      return res.status(400).json({ error: 'id de propuesta inválido' });
    }

    try {
      const proposal = await db.rejectFestivalFactProposal(proposalId, {
        reviewedBy: proposalReviewer(req),
      });
      res.json({ success: true, proposal });
    } catch (err) {
      sendProposalError(res, err, 'Error al rechazar la propuesta de datos');
    }
  });

  // ==========================================
  // ADMIN - Gestion de Usuarios
  // ==========================================

  // Obtener todos los usuarios (admin)
  app.get('/api/admin/users', auth.requireAuth, requireAdmin, async (req, res) => {
    try {
      const result = await db.pool.query(`
      SELECT id, email, name, lastfm_username, role, created_at
      FROM users
      ORDER BY created_at DESC
    `);
      res.json({ users: result.rows });
    } catch (err) {
      console.error('Error obteniendo usuarios:', err);
      res.status(500).json({ error: 'Error al obtener usuarios' });
    }
  });

  // Actualizar usuario (admin)
  app.put('/api/admin/users/:id', auth.requireAuth, requireAdmin, async (req, res) => {
    const userId = parseInt(req.params.id);
    const { name, email, role, lastfm_username, new_password } = req.body;

    try {
      // Verificar que el usuario existe
      const userResult = await db.pool.query('SELECT * FROM users WHERE id = $1', [userId]);
      if (userResult.rows.length === 0) {
        return res.status(404).json({ error: 'Usuario no encontrado' });
      }

      const currentUser = userResult.rows[0];

      // No permitir que un admin se quite su propio rol de admin
      if (userId === req.user.id && currentUser.role?.includes('admin') && !role?.includes('admin')) {
        return res.status(400).json({ error: 'No puedes quitarte tu propio rol de admin' });
      }

      // Construir query de actualizacion
      let updateFields = [];
      let values = [];
      let paramIndex = 1;

      if (name !== undefined) {
        updateFields.push(`name = $${paramIndex++}`);
        values.push(name);
      }
      if (email !== undefined) {
        updateFields.push(`email = $${paramIndex++}`);
        values.push(email.toLowerCase());
      }
      if (role !== undefined) {
        updateFields.push(`role = $${paramIndex++}`);
        values.push(role);
      }
      if (lastfm_username !== undefined) {
        updateFields.push(`lastfm_username = $${paramIndex++}`);
        values.push(lastfm_username || null);
      }
      if (new_password && new_password.length >= 6) {
        const passwordHash = await bcrypt.hash(new_password, SALT_ROUNDS);
        updateFields.push(`password_hash = $${paramIndex++}`);
        values.push(passwordHash);
      } else if (new_password && new_password.length > 0 && new_password.length < 6) {
        return res.status(400).json({ error: 'La contrasena debe tener al menos 6 caracteres' });
      }

      if (updateFields.length === 0) {
        return res.status(400).json({ error: 'No hay campos para actualizar' });
      }

      values.push(userId);
      const query = `UPDATE users SET ${updateFields.join(', ')} WHERE id = $${paramIndex} RETURNING id, email, name, lastfm_username, role, created_at`;

      const result = await db.pool.query(query, values);
      res.json({ success: true, user: result.rows[0] });
    } catch (err) {
      console.error('Error actualizando usuario:', err);
      if (err.code === '23505') {
        return res.status(400).json({ error: 'El email ya esta en uso por otro usuario' });
      }
      res.status(500).json({ error: 'Error al actualizar usuario' });
    }
  });

  // Eliminar usuario (admin)
  app.delete('/api/admin/users/:id', auth.requireAuth, requireAdmin, async (req, res) => {
    const userId = parseInt(req.params.id);

    // No permitir eliminar al usuario actual
    if (userId === req.user.id) {
      return res.status(400).json({ error: 'No puedes eliminar tu propia cuenta' });
    }

    try {
      const deletedUser = await db.deleteUser(userId);

      if (!deletedUser) {
        return res.status(404).json({ error: 'Usuario no encontrado' });
      }

      res.json({ success: true, deleted: deletedUser });
    } catch (err) {
      console.error('Error eliminando usuario:', err);
      res.status(500).json({ error: 'Error al eliminar usuario' });
    }
  });

  // ==========================================
  // ADMIN - Newsletter semanal (migracion 027)
  // ==========================================

  // URL pública para los links del email. En localhost usa http; en Vercel https.
  function requestAppUrl(req) {
    const host = req.get('host');
    if (!host) return process.env.APP_URL || 'https://festivalmatch.vercel.app';
    const local = host.startsWith('localhost') || host.startsWith('127.0.0.1');
    return `${local ? 'http' : 'https'}://${host}`;
  }

  app.get('/api/admin/newsletter/users', auth.requireAuth, requireAdmin, async (req, res) => {
    try {
      const users = await db.getNewsletterUsers();
      res.json({ users });
    } catch (err) {
      console.error('Error leyendo usuarios del newsletter:', err.message);
      res.status(500).json({ error: 'Error al leer los usuarios' });
    }
  });

  app.put('/api/admin/newsletter/users/:id', auth.requireAuth, requireAdmin, async (req, res) => {
    const userId = Number(req.params.id);
    if (!Number.isInteger(userId) || userId <= 0) {
      return res.status(400).json({ error: 'id inválido' });
    }
    if (typeof req.body.optIn !== 'boolean') {
      return res.status(400).json({ error: 'optIn debe ser booleano' });
    }
    try {
      const user = await db.setNewsletterOptIn(userId, req.body.optIn);
      if (!user) return res.status(404).json({ error: 'Usuario no encontrado' });
      res.json({ success: true, user });
    } catch (err) {
      console.error('Error actualizando newsletter del usuario:', err.message);
      res.status(500).json({ error: 'Error al actualizar la suscripción' });
    }
  });

  // Envía un email de prueba SOLO al admin logueado. Incluye un item de muestra
  // si no hay novedades reales, para poder ver el diseño.
  app.post('/api/admin/newsletter/test', auth.requireAuth, requireAdmin, async (req, res) => {
    try {
      const user = req.user;
      const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
      const appUrl = process.env.APP_URL || requestAppUrl(req);
      const unsubscribeUrl = unsubscribeUrlFor(user.id, process.env.NEWSLETTER_SECRET, appUrl);
      const data = await db.getNewsletterData(user.id, since);
      const newsletter = buildNewsletter({
        user, data, since, appUrl, unsubscribeUrl, sample: true, logoSrc: `cid:${LOGO_CID}`,
      });
      const sent = await sendNewsletterEmail({
        to: user.email,
        subject: newsletter.subject,
        html: newsletter.html,
        text: newsletter.text,
        unsubscribeUrl,
      });
      res.json({
        success: true,
        to: user.email,
        subject: newsletter.subject,
        items: newsletter.items.length,
        id: sent && sent.id ? sent.id : null,
      });
    } catch (err) {
      const config = /RESEND_API_KEY|NEWSLETTER_SECRET/.test(err.message);
      console.error('Error enviando newsletter de prueba:', err.message);
      res.status(config ? 400 : 500).json({ error: err.message || 'Error al enviar la prueba' });
    }
  });

  // Vista previa del email en el navegador (no envía nada). Sirve para probar el
  // diseño sin configurar Resend.
  app.get('/api/admin/newsletter/preview', auth.requireAuth, requireAdmin, async (req, res) => {
    try {
      const user = req.user;
      const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
      const appUrl = requestAppUrl(req);
      const unsubscribeUrl = unsubscribeUrlFor(user.id, process.env.NEWSLETTER_SECRET, appUrl);
      const data = await db.getNewsletterData(user.id, since);
      const newsletter = buildNewsletter({ user, data, since, appUrl, unsubscribeUrl, sample: true });
      res.type('html').send(newsletter.html);
    } catch (err) {
      console.error('Error generando preview del newsletter:', err.message);
      res.status(500).type('text').send(err.message || 'Error al generar el preview');
    }
  });

  // Baja del newsletter sin login, con token HMAC firmado. GET para el link del
  // email; POST para el "one-click" de Gmail (List-Unsubscribe-Post).
  async function unsubscribeNewsletterHandler(req, res, { json = false } = {}) {
    const userId = Number(req.query.u);
    const token = String(req.query.t || '');
    const appUrl = process.env.APP_URL || requestAppUrl(req);
    const secret = process.env.NEWSLETTER_SECRET;

    if (!Number.isInteger(userId) || userId <= 0 || !verifyUnsubscribeToken(userId, token, secret)) {
      if (json) return res.status(400).json({ error: 'Enlace inválido' });
      return res.status(400).send(renderUnsubscribePage({
        ok: false, message: 'El enlace de baja no es válido o ya expiró.', appUrl,
      }));
    }

    try {
      const user = await db.unsubscribeNewsletter(userId);
      if (!user) {
        if (json) return res.status(404).json({ error: 'Usuario no encontrado' });
        return res.status(404).send(renderUnsubscribePage({
          ok: false, message: 'El usuario no existe.', appUrl,
        }));
      }
      if (json) return res.json({ success: true });
      res.send(renderUnsubscribePage({
        ok: true, message: 'Listo. Ya no vas a recibir el newsletter.', appUrl,
      }));
    } catch (err) {
      console.error('Error desuscribiendo del newsletter:', err.message);
      if (json) return res.status(500).json({ error: 'Error al desuscribir' });
      res.status(500).send(renderUnsubscribePage({
        ok: false, message: 'No se pudo procesar la baja. Probá de nuevo.', appUrl,
      }));
    }
  }

  app.get('/api/newsletter/unsubscribe', (req, res) => unsubscribeNewsletterHandler(req, res));
  app.post('/api/newsletter/unsubscribe', (req, res) => unsubscribeNewsletterHandler(req, res, { json: true }));

  // ==========================================
  // BUSQUEDA DE ARTISTAS (MusicBrainz)
  // ==========================================

  app.get('/api/search/artists', async (req, res) => {
    const query = req.query.q;

    if (!query || query.length < 2) {
      return res.json({ artists: [] });
    }

    try {
      const response = await axios.get('https://musicbrainz.org/ws/2/artist', {
        params: {
          query: query,
          limit: 10,
          fmt: 'json',
        },
        headers: {
          'User-Agent': 'FestivalMatch/1.0 (https://github.com/festival-match)',
        },
      });

      const artists = response.data.artists.map(artist => ({
        id: artist.id,
        name: artist.name,
        disambiguation: artist.disambiguation || null,
        country: artist.country || null,
      }));

      res.json({ artists });
    } catch (err) {
      console.error('Error buscando artistas:', err.message);
      res.status(500).json({ error: 'Error al buscar artistas' });
    }
  });

  // ==========================================
  // TOUR DATES (Bandsintown API)
  // ==========================================

  // Configuración de regiones
  const REGIONS = {
    europe: {
      // Nombres de países (para Bandsintown API)
      countryNames: [
        'Germany', 'France', 'Spain', 'Italy', 'Netherlands',
        'Belgium', 'Portugal', 'United Kingdom', 'Ireland',
        'Denmark', 'Sweden', 'Norway', 'Finland', 'Poland',
        'Austria', 'Switzerland', 'Czech Republic', 'Czechia', 'Hungary',
        'Croatia', 'Serbia', 'Greece', 'Romania', 'Bulgaria',
        'Slovakia', 'Slovenia', 'Estonia', 'Latvia', 'Lithuania',
        'Luxembourg', 'Iceland', 'Turkey', 'Ukraine', 'Russia'
      ],
      // Códigos de país ISO (para festivals.json)
      countryCodes: [
        'DE', 'FR', 'ES', 'IT', 'NL', 'BE', 'PT', 'GB', 'UK', 'IE',
        'DK', 'SE', 'NO', 'FI', 'PL', 'AT', 'CH', 'CZ', 'HU',
        'HR', 'RS', 'GR', 'RO', 'BG', 'SK', 'SI', 'EE', 'LV', 'LT',
        'LU', 'IS', 'TR', 'UA', 'RU'
      ]
    },
    usa: {
      countryNames: ['United States', 'USA', 'US'],
      countryCodes: ['US', 'USA']
    },
    latam: {
      countryNames: [
        'Mexico', 'Brazil', 'Argentina', 'Chile', 'Colombia',
        'Peru', 'Ecuador', 'Venezuela', 'Uruguay', 'Paraguay',
        'Bolivia', 'Costa Rica', 'Panama', 'Guatemala', 'Honduras',
        'El Salvador', 'Nicaragua', 'Cuba', 'Dominican Republic', 'Puerto Rico'
      ],
      countryCodes: [
        'MX', 'BR', 'AR', 'CL', 'CO', 'PE', 'EC', 'VE', 'UY', 'PY',
        'BO', 'CR', 'PA', 'GT', 'HN', 'SV', 'NI', 'CU', 'DO', 'PR'
      ]
    }
  };

  // Región "global": no es un país nuevo, es la unión de las tres regiones.
  // Se agrega acá para que todos los endpoints que ya usan REGIONS[region]
  // funcionen sin casos especiales. El loop de "otras regiones" de abajo la
  // saltea para no decir que un evento europeo también está en "global".
  const ALL_COUNTRY_CODES = [...new Set(Object.values(REGIONS).flatMap((r) => r.countryCodes))];
  const ALL_COUNTRY_NAMES = [...new Set(Object.values(REGIONS).flatMap((r) => r.countryNames))];
  REGIONS.global = {
    countryNames: ALL_COUNTRY_NAMES,
    countryCodes: ALL_COUNTRY_CODES,
  };

  // Alias para compatibilidad
  const EUROPEAN_COUNTRIES = REGIONS.europe.countryNames;

  // Cache de 2 niveles para tour dates:
  // Nivel 1: Memoria (tourDatesCache) - ultra rápido, se pierde al reiniciar
  // Nivel 2: PostgreSQL (db.getTourCache) - persistente, sobrevive reinicios
  const tourDatesCache = {};
  const CACHE_DURATION = 24 * 60 * 60 * 1000; // 24 horas

  // Funcion para buscar artista en festivales
  //
  // Recibe el catalogo ya cargado en vez de llamar a db.getFestivals() por su
  // cuenta: el unico caller (/api/artist-events/:artistName) ya lo tiene en la
  // mano para el filtro por region, y dos queries al mismo catalogo en un
  // request es trabajo de sobra con un pool de max: 1.
  function findArtistInFestivals(artistName, festivals) {
    const normalizedArtist = normalizeString(artistName);
    const festivalMatches = [];

    for (const festival of festivals) {
      if (festival.lineup && festival.lineup.length > 0) {
        const found = festival.lineup.find(a => normalizeString(a) === normalizedArtist);
        if (found) {
          festivalMatches.push({
            name: festival.name,
            dates: festival.dates,
            location: festival.location,
            country: festival.country,
            website: festival.website
          });
        }
      }
    }

    return festivalMatches;
  }

  app.get('/api/artist-events/:artistName', async (req, res) => {
    const artistName = req.params.artistName;
    const region = req.query.region || 'europe';
    const regionConfig = REGIONS[region] || REGIONS.europe;

    if (!artistName) {
      return res.status(400).json({ error: 'Nombre de artista requerido' });
    }

    // Buscar en festivales de la región seleccionada
    //
    // El catalogo se lee de la DB (paso 4), y este endpoint NO tiene try/catch
    // alrededor: un fallo de base no puede devolver 500, porque
    // festivalAppearances se agrega a la respuesta en todos los caminos (cache en
    // memoria, cache en DB, y la llamada a la API). Se degrada a lista vacía, que
    // es el mismo criterio que ya usa el NIVEL 2 de abajo con su cache.
    let allFestivalAppearances = [];
    try {
      allFestivalAppearances = findArtistInFestivals(artistName, await db.getFestivals());
    } catch (err) {
      console.warn(`[Catalogo] no se pudo leer la tabla festivals: ${err.message}`);
    }
    const festivalAppearances = allFestivalAppearances.filter(f =>
      regionConfig.countryCodes.includes(f.country)
    );

    // NIVEL 1: Check cache en memoria (más rápido)
    const cacheKey = `${artistName.toLowerCase()}_${region}`;
    if (tourDatesCache[cacheKey] && Date.now() - tourDatesCache[cacheKey].timestamp < CACHE_DURATION) {
      console.log(`[Cache MEMORIA] ${artistName} (${region})`);
      const cachedData = { ...tourDatesCache[cacheKey].data };
      cachedData.festivalAppearances = festivalAppearances;
      return res.json(cachedData);
    }

    // NIVEL 2: Check cache en base de datos (persiste entre reinicios)
    // Un fallo de DB no debe romper la respuesta: se trata como cache miss.
    let dbCacheData = null;
    try {
      dbCacheData = await db.getTourCache(artistName, region);
    } catch (err) {
      console.warn(`[Cache DB] no se pudo leer el cache de ${artistName}: ${err.message}`);
    }
    if (dbCacheData) {
      console.log(`[Cache DB] ${artistName} (${region})`);
      // Guardar en memoria para próximas consultas rápidas
      tourDatesCache[cacheKey] = {
        data: dbCacheData,
        timestamp: Date.now()
      };
      const cachedData = { ...dbCacheData };
      cachedData.festivalAppearances = festivalAppearances;
      return res.json(cachedData);
    }

    // NIVEL 3: No hay cache, llamar a la API
    console.log(`[API Bandsintown] ${artistName} (${region})`);
    try {
      const encodedName = encodeURIComponent(artistName);
      const response = await axios.get(
        `https://rest.bandsintown.com/artists/${encodedName}/events`,
        {
          params: {
            app_id: 'festival_match_app',
            date: 'upcoming'
          },
          headers: {
            'Accept': 'application/json'
          },
          timeout: 5000
        }
      );

      if (!Array.isArray(response.data)) {
        throw new Error('Respuesta invalida de Bandsintown');
      }

      // Filtrar eventos por región seleccionada
      const regionEvents = response.data
        .filter(event => regionConfig.countryNames.includes(event.venue?.country))
        .slice(0, 10)
        .map(event => ({
          id: event.id,
          date: event.datetime,
          venue: event.venue?.name || 'Venue TBA',
          city: event.venue?.city || '',
          country: event.venue?.country || '',
          url: event.url || event.offers?.[0]?.url || null,
          lineup: event.lineup || []
        }));

      // Buscar en qué otras regiones tiene eventos
      const otherRegions = [];
      for (const [regKey, regConf] of Object.entries(REGIONS)) {
        if (regKey !== region && regKey !== 'global') {
          const hasEvents = response.data.some(e => regConf.countryNames.includes(e.venue?.country));
          if (hasEvents) {
            otherRegions.push(regKey);
          }
        }
      }

      const result = {
        artist: artistName,
        region: region,
        events: regionEvents,
        totalRegionEvents: response.data.filter(e => regionConfig.countryNames.includes(e.venue?.country)).length,
        festivalAppearances: festivalAppearances,
        otherRegionsWithEvents: otherRegions,
        bandsintownUrl: `https://www.bandsintown.com/a/${encodeURIComponent(artistName)}`
      };

      // Guardar en memoria (nivel 1)
      tourDatesCache[cacheKey] = {
        data: result,
        timestamp: Date.now()
      };

      // Guardar en base de datos (nivel 2 - persiste entre reinicios)
      // Sin await a propósito: escribir la cache no debe retrasar la respuesta,
      // y si falla solo perdemos el cache, no el request.
      db.setTourCache(artistName, region, result).catch(err =>
        console.warn(`[Cache DB] no se pudo guardar el cache de ${artistName}: ${err.message}`)
      );

      res.json(result);
    } catch (err) {
      console.error('Error obteniendo tour dates para', artistName, ':', err.message);

      const result = {
        artist: artistName,
        region: region,
        events: [],
        totalRegionEvents: 0,
        festivalAppearances: festivalAppearances,
        otherRegionsWithEvents: [],
        bandsintownUrl: `https://www.bandsintown.com/a/${encodeURIComponent(artistName)}`,
        apiError: true
      };

      res.json(result);
    }
  });

  // ==========================================
  // FESTIVALES - Usuario logueado
  // ==========================================

  // Catálogo completo o por región para búsquedas y vistas
  app.get('/api/festivals', async (req, res) => {
    try {
      const region = req.query.region;
      let festivals = await db.getFestivals();

      if (region && REGIONS[region]) {
        festivals = festivals.filter(f => REGIONS[region].countryCodes.includes(f.country));
      }

      res.json({ festivals });
    } catch (err) {
      console.error('Error obteniendo catálogo de festivales:', err.message);
      res.status(500).json({ error: 'Error al obtener festivales' });
    }
  });

  app.get('/api/user/festivals', auth.requireAuth, async (req, res) => {
    try {
      const region = req.query.region || 'europe';
      const regionConfig = REGIONS[region] || REGIONS.europe;

      // Filtrar festivales por región
      const regionFestivals = (await db.getFestivals()).filter(f =>
        regionConfig.countryCodes.includes(f.country)
      );

      // Obtener festivales favoritos del usuario
      const userFavorites = await db.getUserFavoriteFestivals(req.user.id);
      const favoriteIds = new Set(userFavorites.map(f => f.festival_id));

      const userArtistsList = await db.getUserArtists(req.user.id);
      const userArtists = userArtistsList.map(a => normalizeString(a.artist_name));

      if (userArtists.length === 0) {
        return res.json({
          festivals: regionFestivals.map(f => ({
            ...f,
            matchPercentage: 0,
            matchedArtists: 0,
            totalUserArtists: 0,
            artistsInCommon: [],
            isFavorite: favoriteIds.has(f.id),
          })),
          message: 'Anade artistas a tu perfil para ver tu compatibilidad',
        });
      }

      const festivalsWithMatch = regionFestivals.map(festival => {
        const festivalArtists = festival.lineup.map(a => normalizeString(a));
        const matches = userArtists.filter(artist => festivalArtists.includes(artist));
        const matchPercentage = Math.round((matches.length / userArtists.length) * 100);

        return {
          ...festival,
          matchPercentage,
          matchedArtists: matches.length,
          totalUserArtists: userArtists.length,
          artistsInCommon: festival.lineup.filter(a =>
            userArtists.includes(normalizeString(a))
          ),
          isFavorite: favoriteIds.has(festival.id),
        };
      });

      festivalsWithMatch.sort((a, b) => b.matchPercentage - a.matchPercentage);

      res.json({ festivals: festivalsWithMatch });
    } catch (err) {
      console.error('Error calculando matches:', err.message);
      res.status(500).json({ error: 'Error al calcular matches' });
    }
  });

  // ==========================================
  // MODO DEMO (sin autenticacion)
  // ==========================================

  app.get('/api/demo/artists', async (req, res) => {
    try {
      const profile = await db.getDemoProfile();
      if (!profile) return res.status(503).json({ error: 'El perfil demo todavía no está configurado' });
      res.json({ artists: profile.artists, isDemo: true });
    } catch (err) {
      console.error('Error cargando artistas demo:', err.message);
      res.status(500).json({ error: 'Error al cargar el modo demo' });
    }
  });

  app.get('/api/demo/festivals', async (req, res) => {
    try {
      const region = req.query.region || 'europe';
      const regionConfig = REGIONS[region] || REGIONS.europe;
      const profile = await db.getDemoProfile();
      if (!profile) return res.status(503).json({ error: 'El perfil demo todavía no está configurado' });

      // Filtrar festivales por región
      const regionFestivals = (await db.getFestivals()).filter(f =>
        regionConfig.countryCodes.includes(f.country)
      );

      const userArtists = profile.artists.map(a => normalizeString(a.name));
      const favoriteIds = new Set(profile.favoriteFestivalIds);

      const festivalsWithMatch = regionFestivals.map(festival => {
        const festivalArtists = festival.lineup.map(a => normalizeString(a));
        const matches = userArtists.filter(artist => festivalArtists.includes(artist));
        const matchPercentage = userArtists.length > 0
          ? Math.round((matches.length / userArtists.length) * 100)
          : 0;

        return {
          ...festival,
          matchPercentage,
          matchedArtists: matches.length,
          totalUserArtists: userArtists.length,
          artistsInCommon: festival.lineup.filter(a =>
            userArtists.includes(normalizeString(a))
          ),
          isFavorite: favoriteIds.has(festival.id),
        };
      });

      festivalsWithMatch.sort((a, b) => b.matchPercentage - a.matchPercentage);

      res.json({ festivals: festivalsWithMatch, isDemo: true });
    } catch (err) {
      console.error('Error en modo demo:', err.message);
      res.status(500).json({ error: 'Error al cargar el modo demo' });
    }
  });

  // ==========================================
  // SPOTIFY: conexión OAuth y sugerencias de top artists
  // ==========================================

  app.get('/auth/spotify/login', auth.requireAuth, (req, res) => {
    const { clientId, clientSecret, redirectUri, tokenKey } = getSpotifyConfig();
    if (!clientId || !clientSecret || !redirectUri || !tokenKey) {
      return res.redirect('/preferences?spotify_error=not_configured');
    }

    try {
      getSpotifyEncryptionKey();
    } catch (err) {
      console.error(err.message);
      return res.redirect('/preferences?spotify_error=not_configured');
    }

    const state = crypto.randomBytes(32).toString('base64url');
    const authorizeUrl = new URL(SPOTIFY_AUTH_URL);
    authorizeUrl.search = new URLSearchParams({
      response_type: 'code',
      client_id: clientId,
      scope: SPOTIFY_SCOPES,
      redirect_uri: redirectUri,
      state,
    }).toString();

    res.cookie('spotify_oauth_state', state, spotifyOAuthCookieOptions());
    res.redirect(authorizeUrl.toString());
  });

  app.get('/auth/spotify/callback', auth.requireAuth, async (req, res) => {
    const { clientId, clientSecret, redirectUri } = getSpotifyConfig();
    const { code, error, state } = req.query;
    const expectedState = req.cookies?.spotify_oauth_state;
    const clearStateCookie = () => res.clearCookie('spotify_oauth_state', {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production' || process.env.VERCEL === '1',
      sameSite: 'lax',
      path: '/auth/spotify',
    });

    if (error) {
      clearStateCookie();
      return res.redirect('/preferences?spotify_error=authorization_denied');
    }

    const receivedState = Buffer.from(String(state || ''));
    const savedState = Buffer.from(String(expectedState || ''));
    if (!code || !expectedState || receivedState.length !== savedState.length ||
        !crypto.timingSafeEqual(receivedState, savedState)) {
      clearStateCookie();
      return res.redirect('/preferences?spotify_error=state_mismatch');
    }

    clearStateCookie();

    if (!clientId || !clientSecret || !redirectUri) {
      return res.redirect('/preferences?spotify_error=not_configured');
    }

    try {
      const tokenResponse = await axios.post(
        SPOTIFY_TOKEN_URL,
        new URLSearchParams({
          grant_type: 'authorization_code',
          code: String(code),
          redirect_uri: redirectUri,
        }),
        {
          auth: { username: clientId, password: clientSecret },
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        }
      );

      if (!tokenResponse.data.refresh_token) {
        throw new Error('Spotify no devolvió un refresh token');
      }

      await db.setSpotifyConnection(
        req.user.id,
        encryptSpotifyToken(tokenResponse.data.refresh_token)
      );
      res.redirect('/preferences');
    } catch (err) {
      console.error('Error conectando Spotify:', err.response?.status || err.message);
      res.redirect('/preferences?spotify_error=connection_failed');
    }
  });

  app.get('/api/spotify/connection', auth.requireAuth, async (req, res) => {
    try {
      const connection = await db.getSpotifyConnection(req.user.id);
      res.json({ connected: Boolean(connection) });
    } catch (err) {
      console.error('Error consultando conexión de Spotify:', err.message);
      res.status(500).json({ error: 'No se pudo consultar la conexión de Spotify' });
    }
  });

  app.delete('/api/spotify/connection', auth.requireAuth, async (req, res) => {
    try {
      await db.deleteSpotifyConnection(req.user.id);
      res.json({ success: true });
    } catch (err) {
      console.error('Error desconectando Spotify:', err.message);
      res.status(500).json({ error: 'No se pudo desconectar Spotify' });
    }
  });

  app.get('/api/spotify/top-artists', auth.requireAuth, async (req, res) => {
    const { clientId, clientSecret } = getSpotifyConfig();
    if (!clientId || !clientSecret) {
      return res.status(503).json({ error: 'Spotify no está configurado en el servidor' });
    }

    try {
      const connection = await db.getSpotifyConnection(req.user.id);
      if (!connection) {
        return res.status(404).json({ error: 'Conecta tu cuenta de Spotify primero' });
      }

      const refreshToken = decryptSpotifyToken(connection.refresh_token_encrypted);
      const refreshed = await axios.post(
        SPOTIFY_TOKEN_URL,
        new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refreshToken }),
        {
          auth: { username: clientId, password: clientSecret },
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        }
      );

      if (refreshed.data.refresh_token) {
        await db.setSpotifyConnection(
          req.user.id,
          encryptSpotifyToken(refreshed.data.refresh_token)
        );
      }

      const response = await axios.get(SPOTIFY_TOP_ARTISTS_URL, {
        headers: { Authorization: `Bearer ${refreshed.data.access_token}` },
        params: { limit: 50, time_range: 'medium_term' },
      });

      res.json({
        artists: (response.data.items || []).map(artist => ({
          name: artist.name,
          image: artist.images?.[0]?.url || null,
          genres: artist.genres || [],
        })),
      });
    } catch (err) {
      const status = err.response?.status;
      console.error('Error obteniendo top artists de Spotify:', status || err.message);

      if (status === 400 && err.response?.data?.error === 'invalid_grant') {
        await db.deleteSpotifyConnection(req.user.id).catch(() => {});
        return res.status(401).json({ error: 'La conexión venció; conecta Spotify de nuevo' });
      }
      if (status === 403) {
        return res.status(403).json({ error: 'Tu cuenta de Spotify debe estar autorizada en la allowlist de la app' });
      }
      if (status === 429) {
        return res.status(429).json({ error: 'Spotify limitó las consultas; espera un momento e intenta de nuevo' });
      }
      res.status(502).json({ error: 'Spotify no pudo devolver tus artistas ahora' });
    }
  });

  // ==========================================
  // UTILIDADES
  // ==========================================

  function normalizeString(str) {
    return str
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim();
  }

  // (getLocalIP y currentYear viven a nivel de modulo, arriba del archivo)

  // ==========================================
  // AÑO ACTUAL
  // ==========================================
  // `currentYear` se declara a nivel de modulo (arriba de este archivo), no
  // adentro de registerServer(), porque initServices() también lo usa.

  // Endpoint para obtener el año actual
  app.get('/api/current-year', (req, res) => {
    res.json({ year: currentYear });
  });

  // Vercel agrega el país inferido por IP en el request. Solo se usa para la
  // primera visita: la preferencia manual queda en localStorage del navegador.
  app.get('/api/region-default', (req, res) => {
    const country = String(req.headers['x-vercel-ip-country'] || '').toUpperCase();
    const europe = new Set([
      'AD', 'AL', 'AT', 'BA', 'BE', 'BG', 'BY', 'CH', 'CY', 'CZ', 'DE', 'DK', 'EE',
      'ES', 'FI', 'FR', 'GB', 'GR', 'HR', 'HU', 'IE', 'IS', 'IT', 'LI', 'LT', 'LU',
      'LV', 'MC', 'MD', 'ME', 'MK', 'MT', 'NL', 'NO', 'PL', 'PT', 'RO', 'RS', 'RU',
      'SE', 'SI', 'SK', 'SM', 'TR', 'UA', 'VA', 'XK'
    ]);
    const latam = new Set([
      'AR', 'BO', 'BR', 'BZ', 'CL', 'CO', 'CR', 'CU', 'DO', 'EC', 'SV', 'GT', 'HN',
      'HT', 'MX', 'NI', 'PA', 'PE', 'PY', 'UY', 'VE'
    ]);

    const region = latam.has(country) ? 'latam'
      : europe.has(country) ? 'europe'
        : country === 'US' ? 'usa'
          : null;
    res.json({ region, country: /^[A-Z]{2}$/.test(country) ? country : null });
  });

  // ==========================================
  // LAST.FM API - Sugerencias de Artistas
  // ==========================================

  app.get('/api/lastfm/top-artists', async (req, res) => {
    const { user } = req.query;

    if (!user || user.trim().length === 0) {
      return res.status(400).json({ error: 'Usuario de Last.fm requerido' });
    }

    const apiKey = process.env.LASTFM_API_KEY;
    if (!apiKey || apiKey === 'tu_lastfm_api_key') {
      return res.status(500).json({ error: 'Last.fm API no configurada' });
    }

    try {
      const response = await axios.get('http://ws.audioscrobbler.com/2.0/', {
        params: {
          method: 'user.gettopartists',
          user: user.trim(),
          api_key: apiKey,
          format: 'json',
          limit: 30,
          period: 'overall' // overall, 7day, 1month, 3month, 6month, 12month
        }
      });

      if (response.data.error) {
        return res.status(404).json({ error: 'Usuario no encontrado en Last.fm' });
      }

      const artists = response.data.topartists?.artist || [];

      res.json({
        user: user.trim(),
        artists: artists.map(a => ({
          name: a.name,
          playcount: parseInt(a.playcount) || 0,
          url: a.url
        }))
      });
    } catch (err) {
      console.error('Error fetching Last.fm top artists:', err.message);
      if (err.response?.status === 404) {
        return res.status(404).json({ error: 'Usuario no encontrado en Last.fm' });
      }
      res.status(500).json({ error: 'Error al conectar con Last.fm' });
    }
  });

  // ==========================================
  // MÉTRICAS DE INTERÉS POR FESTIVAL (migración 028)
  // ==========================================
  //
  // Tres eventos agregados por día, sin datos personales:
  //   - festival_view: lo manda el frontend al renderizar la ficha.
  //   - ticket_click / website_click: se registran acá en el servidor al pasar
  //     por /go/entradas/:id y /go/sitio/:id, así no se pierden si el navegador
  //     bloquea JS o el beacon. El redirect usa 302 + no-store para que cada
  //     click cuente y el navegador no cachee el salto.

  const CLIENT_METRIC_EVENTS = new Set(['festival_view']);

  // El rol se resuelve SIEMPRE en el servidor desde la cookie de sesión. Un
  // visitante sin sesión (la mayoría) cuenta como anonymous; un usuario
  // logueado común, user; admin o dev, admin. No confiamos en lo que mande el
  // cliente.
  async function resolveMetricsRole(req) {
    const sessionId = req.cookies?.session || req.headers['x-session-id'];
    if (!sessionId) return 'anonymous';
    try {
      const session = await db.getSession(sessionId);
      if (!session) return 'anonymous';
      const role = String(session.role || '').toLowerCase();
      if (role.includes('admin') || role.includes('dev')) return 'admin';
      return 'user';
    } catch (err) {
      console.error('Error resolviendo rol para métricas:', err.message);
      return 'anonymous';
    }
  }

  app.post('/api/festival-events', async (req, res) => {
    const rawId = req.body && req.body.festivalId;
    const festivalId = typeof rawId === 'string' ? rawId.trim() : '';
    const eventType = req.body && req.body.event;
    if (!festivalId || festivalId.length > 100 || !CLIENT_METRIC_EVENTS.has(eventType)) {
      return res.status(400).json({ error: 'Evento inválido' });
    }
    try {
      const roleGroup = await resolveMetricsRole(req);
      const recorded = await db.recordFestivalEvent(festivalId, eventType, roleGroup);
      if (!recorded) {
        return res.status(404).json({ error: 'Festival no encontrado' });
      }
      return res.status(204).end();
    } catch (err) {
      console.error('Error registrando evento de festival:', err.message);
      return res.status(500).json({ error: 'Error al registrar el evento' });
    }
  });

  const registerFestivalRedirect = (route, eventType) => {
    app.get(route, async (req, res) => {
      const festivalId = String(req.params.festivalId || '').trim();
      if (!festivalId) {
        return res.status(400).type('text/plain').send('Festival inválido');
      }
      try {
        const website = await db.getFestivalWebsite(festivalId);
        if (website === null) {
          return res.status(404).type('text/plain').send('Festival no encontrado');
        }

        // El registro del click es best-effort: si falla la métrica, el usuario
        // igual tiene que poder salir hacia la página oficial.
        try {
          const roleGroup = await resolveMetricsRole(req);
          await db.recordFestivalEvent(festivalId, eventType, roleGroup);
        } catch (metricError) {
          console.error(`Error registrando métrica ${eventType}:`, metricError.message);
        }

        res.set('Cache-Control', 'no-store');
        let target = null;
        try {
          const parsed = new URL(String(website || '').trim());
          if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
            target = parsed.toString();
          }
        } catch {
          target = null;
        }
        if (!target) {
          return res.redirect(302, `/festival/${encodeURIComponent(festivalId)}`);
        }
        return res.redirect(302, target);
      } catch (err) {
        console.error('Error redirigiendo salida de festival:', err.message);
        return res.status(500).type('text/plain').send('Error interno del servidor');
      }
    });
  };

  // Cuando exista `festivals.tickets_url` (fase de afiliados), /go/entradas
  // redirigirá a ese link; por ahora usa el website oficial como fallback.
  registerFestivalRedirect('/go/entradas/:festivalId', 'ticket_click');
  registerFestivalRedirect('/go/sitio/:festivalId', 'website_click');

  app.get('/api/admin/festival-metrics', auth.requireAuth, requireAdmin, async (req, res) => {
    const rawDays = req.query.days === undefined ? '30' : String(req.query.days);
    const days = Number(rawDays);
    if (!db.METRIC_RANGES.includes(days)) {
      return res.status(400).json({ error: 'Rango inválido. Usá 7, 30 o 90 días.' });
    }

    // Por defecto admin/dev queda afuera de las métricas; si el admin los
    // activa, el frontend manda roles=anonymous,user,admin.
    let roles = Array.from(db.DEFAULT_METRIC_ROLES);
    if (req.query.roles !== undefined) {
      const parsed = String(req.query.roles || '')
        .split(',')
        .map(role => role.trim())
        .filter(Boolean);
      if (parsed.some(role => !db.METRIC_ROLE_GROUPS.includes(role))) {
        return res.status(400).json({ error: 'Rol de métrica inválido' });
      }
      roles = Array.from(new Set(parsed));
    }

    try {
      const metrics = await db.getFestivalMetrics(days, roles);
      res.json(metrics);
    } catch (err) {
      console.error('Error leyendo métricas de festivales:', err.message);
      res.status(500).json({ error: 'Error al leer las métricas' });
    }
  });

  // ==========================================
  // ADMIN - Modelo de IA del radar (22/12/2026)
  // ==========================================
  //
  // El modelo se guarda en app_settings (key ai_model) y lo leen el extractor
  // semanal, "Extraer flyer" y festival-facts. El catálogo de OpenRouter se
  // consulta desde el servidor (evita CORS y expone solo lo necesario) y se
  // filtra a modelos con visión + response_format. Solo se guarda un id que
  // exista en ese catálogo: el panel no puede apuntar a algo inexistente.
  app.get('/api/admin/ai-model', auth.requireAuth, requireAdmin, async (req, res) => {
    try {
      res.set('Cache-Control', 'no-store');
      res.json(await getAdminAiState(aiSettingsQuery, process.env));
    } catch (err) {
      console.error('Error leyendo modelo de IA:', err.message);
      res.status(500).json({ error: 'Error al leer el modelo de IA' });
    }
  });

  app.get('/api/admin/ai-models', auth.requireAuth, requireAdmin, async (req, res) => {
    try {
      const catalog = await loadOpenRouterCatalog({ force: req.query.refresh === '1' });
      res.set('Cache-Control', 'no-store');
      res.json(catalog);
    } catch (err) {
      console.error('Error consultando catálogo de OpenRouter:', err.message);
      res.status(502).json({ error: `No se pudo consultar OpenRouter: ${err.message}` });
    }
  });

  app.patch('/api/admin/ai-model', auth.requireAuth, requireAdmin, async (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const modelId = typeof body.model === 'string' ? body.model.trim() : '';
    if (!modelId) return res.status(400).json({ error: 'Falta el modelo.' });
    try {
      const catalog = await loadOpenRouterCatalog();
      const entry = catalog.models.find((model) => model.id === modelId);
      if (!entry) {
        return res.status(400).json({
          error: 'Ese modelo no está disponible o no es compatible (requiere visión y response_format).',
        });
      }
      await saveAiConfig(aiSettingsQuery, entry, proposalReviewer(req));
      res.set('Cache-Control', 'no-store');
      res.json({ success: true, ...(await getAdminAiState(aiSettingsQuery, process.env)) });
    } catch (err) {
      const status = err.statusCode || 500;
      if (status >= 500) console.error('Error guardando modelo de IA:', err.message);
      res.status(status).json({ error: err.message || 'Error al guardar el modelo de IA' });
    }
  });

  app.delete('/api/admin/ai-model', auth.requireAuth, requireAdmin, async (req, res) => {
    try {
      await resetAiConfig(aiSettingsQuery);
      res.set('Cache-Control', 'no-store');
      res.json({ success: true, ...(await getAdminAiState(aiSettingsQuery, process.env)) });
    } catch (err) {
      console.error('Error restableciendo modelo de IA:', err.message);
      res.status(500).json({ error: 'Error al restablecer el modelo de IA' });
    }
  });

  // ==========================================
  // HEALTH CHECK
  // ==========================================

  app.get('/health', (req, res) => {
    res.status(200).send('OK');
  });

  // ==========================================
  // CATCH-ALL: Servir index.html para rutas del cliente
  // ==========================================

  app.get('*', (req, res) => {
    if (req.path.startsWith('/api/') || req.path.startsWith('/auth/')) {
      return res.status(404).json({ error: 'Not found' });
    }
    // En produccion esta ruta no deberia alcanzarse nunca: el rewrite de
    // vercel.json manda todo lo que no sea /api, /auth, /health o /go a /index.html,
    // y ese archivo lo sirve el CDN. Si una ruta de la SPA llegara igual hasta
    // aca, en Vercel el sendFile falla (public/ no viaja en el bundle de la
    // funcion y express.static se ignora), asi que avisamos con un mensaje claro
    // en vez de dejar un 500 opaco.
    res.sendFile(path.join(__dirname, '../public/index.html'), err => {
      if (!err) return;
      console.error('Catch-all: no se pudo servir public/index.html para', req.originalUrl, '->', err.message);
      if (res.headersSent) return;
      res.status(404).type('text/plain').send('No encontrado');
    });
  });

  // ==========================================
  // ERROR HANDLER
  // ==========================================
  // Sin esto, un error devuelve el HTML de Express y deja la función de Vercel en
  // un estado indefinido. Express 4 tampoco captura rechazos de handlers async,
  // así que este handler es la red de seguridad final.
  app.use((err, req, res, next) => {
    console.error('Error no manejado en', req.method, req.originalUrl, '->', err);
    if (res.headersSent) return next(err);
    res.status(500).json({ error: 'Error interno del servidor' });
  });

} // fin registerServer(app)

// ==========================================
// INICIAR SERVIDOR
// ==========================================

/**
 * Inicializa los servicios que la app necesita para responder: base de datos y
 * año actual. Lo llama app.js despues de poner a escuchar el puerto.
 *
 * Nunca tira: si la DB no esta disponible (falta DATABASE_URL, Supabase paused,
 * etc.) loguea y sigue. La app levanta igual y solo se cae lo que necesita DB
 * (login, registro, favoritos, preferencias); el resto, incluido el modo demo,
 * sigue respondiendo.
 */
async function initServices() {
  try {
    const usesSharedProductionDatabase =
      process.env.VERCEL !== '1' && process.env.ALLOW_LOCAL_PRODUCTION_DB === 'true';

    if (usesSharedProductionDatabase) {
      console.log('Base Supabase compartida: se omite initDatabase() para no alterar el esquema de producción');
      await db.pool.query('SELECT 1');
    } else {
      await db.initDatabase();
    }
    const localIP = getLocalIP();

    console.log(`\nFestival Match ${currentYear} inicializado correctamente:`);
    console.log(`   - Local:   http://localhost:${PORT}`);
    if (localIP) {
      console.log(`   - Red:     http://${localIP}:${PORT}`);
    }
    console.log('\nConfiguracion:');
    console.log('   - Base de datos: PostgreSQL (conectada)');
    console.log('   - Google OAuth: ' + (process.env.GOOGLE_CLIENT_ID ? 'Configurado' : 'No configurado'));
    console.log('   - Spotify API: ' + (process.env.SPOTIFY_CLIENT_ID && process.env.SPOTIFY_CLIENT_ID !== 'tu_spotify_client_id' ? 'Configurado' : 'No configurado (deshabilitado)'));
    console.log('   - Last.fm API: ' + (process.env.LASTFM_API_KEY && process.env.LASTFM_API_KEY !== 'tu_lastfm_api_key' ? 'Configurado' : 'No configurado'));
  } catch (error) {
    console.error('Error inicializando servicios:', error.message);
    console.log('El servidor sigue corriendo, pero algunas funciones pueden no estar disponibles');
  }
}

module.exports = { registerServer, initServices, PORT };
