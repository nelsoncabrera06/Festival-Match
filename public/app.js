// Festival Match - Cliente JavaScript v2

const API_BASE = '';

// Estado de la aplicacion
let currentUser = null;
let isDemo = false;
let myArtists = [];
let myGenres = [];
let myFavoriteFestivals = []; // IDs de festivales favoritos
let availableGenres = [];
let searchTimeout = null;
let searchTimeoutTab = null;
let festivalSearchTimeout = null;
let artistTourData = {}; // Cache de tour dates
const artistTourCollapsed = {}; // Cards de gira contraidas, por artista (estado de sesión)
let toursLoadEpoch = 0; // Numero de carga: invalida respuestas de una region ya abandonada
let artistsToursPending = 0; // Cuantos artistas faltan llegar durante la carga
const nextCalendarMonth = new Date();
nextCalendarMonth.setDate(1);
nextCalendarMonth.setMonth(nextCalendarMonth.getMonth() + 1);
let calendarMonth = nextCalendarMonth.getMonth();
let calendarYear = nextCalendarMonth.getFullYear();
let festivalsData = []; // Cache de festivales para calendario
let currentRegion = 'usa'; // Región actual; se ajusta en init con preferencia/IP/ubicación
let currentCountry = ''; // Filtro de país ('' = todos)
let detectedCountry = ''; // País inferido por IP para la primera selección
let preferredCountry = ''; // País elegido manualmente en una visita anterior
let currentCity = ''; // Filtro de ciudad ('' = todas)
let currentFestivalSearch = '';
let showFavoritesOnly = false; // Paso 6 (09/10): filtro "solo favoritos"
let currentYear = new Date().getFullYear(); // Año actual (se actualiza desde el servidor)
let userRole = 'user'; // Rol del usuario
let isUserAdmin = false; // Es admin?
let currentAdminFilter = 'pending'; // Filtro actual de sugerencias admin
let currentProposalFilter = 'pending'; // Filtro actual de propuestas de lineup
let currentFactFilter = 'pending'; // Filtro actual de propuestas de datos
let currentAdminTab = 'users'; // Tab activo del admin (suggestions, proposals, festivals, users)
let adminFestivalsData = []; // Cache de festivales para admin
let adminUsersData = []; // Cache de usuarios para admin
let adminProposalsData = []; // Cache de propuestas de lineup para admin
let adminFactsData = []; // Cache de propuestas de datos para admin
let adminFlyerCandidatesData = []; // Cache de candidatas a flyer para admin
let currentAdminFestivalSearch = ''; // Filtro de la tabla de Festivales del admin
let currentUsersTab = 'users'; // Sub-tab de Usuarios: users | newsletter
let currentMetricsDays = 30; // Rango del tab Métricas del admin: 7 | 30 | 90
let currentMetricsRoles = ['anonymous', 'user']; // Admin/Dev excluido por defecto
let adminAiState = null; // Estado del tab IA (modelo actual, fallback, hasKey)
let adminAiCatalog = null; // Catálogo de OpenRouter (solo modelos compatibles)
let adminAiCatalogError = null; // Error al consultar el catálogo
let adminAiCatalogLoading = false;
let adminAiSelected = null; // Modelo seleccionado en la lista (antes de guardar)
let adminAiSearch = ''; // Buscador de modelos
let adminAiStatusMessage = null; // { type: 'ok'|'error', text }
let flyerManualFestivalId = ''; // Festival elegido en "Cargar flyer a mano"
let userToDelete = null; // Usuario pendiente de eliminar

// Mapeo de códigos de país a nombres con banderas
const COUNTRY_INFO = {
  // Europa
  'ES': { name: 'España', flag: '🇪🇸' },
  'DE': { name: 'Alemania', flag: '🇩🇪' },
  'FI': { name: 'Finlandia', flag: '🇫🇮' },
  'BE': { name: 'Bélgica', flag: '🇧🇪' },
  'NL': { name: 'Países Bajos', flag: '🇳🇱' },
  'PT': { name: 'Portugal', flag: '🇵🇹' },
  'DK': { name: 'Dinamarca', flag: '🇩🇰' },
  'PL': { name: 'Polonia', flag: '🇵🇱' },
  'HU': { name: 'Hungría', flag: '🇭🇺' },
  'HR': { name: 'Croacia', flag: '🇭🇷' },
  'GB': { name: 'Reino Unido', flag: '🇬🇧' },
  'FR': { name: 'Francia', flag: '🇫🇷' },
  'RS': { name: 'Serbia', flag: '🇷🇸' },
  // USA
  'US': { name: 'Estados Unidos', flag: '🇺🇸' },
  // Latam
  'AR': { name: 'Argentina', flag: '🇦🇷' },
  'CL': { name: 'Chile', flag: '🇨🇱' },
  'BR': { name: 'Brasil', flag: '🇧🇷' },
  'MX': { name: 'México', flag: '🇲🇽' },
  'CO': { name: 'Colombia', flag: '🇨🇴' }
};

// Elementos del DOM
const elements = {};

// Obtener año actual del servidor
async function updateCurrentYear() {
  try {
    const response = await fetch('/api/current-year');
    const data = await response.json();
    currentYear = data.year;

    // Actualizar título de la página
    document.title = 'Festival Match';

    // Actualizar logo si existe
    const logoText = document.querySelector('.logo-text');
    if (logoText) {
      logoText.textContent = 'Festival Match';
    }
  } catch (err) {
    console.log('No se pudo obtener el año del servidor, usando año local:', currentYear);
  }
}

// Inicializacion
document.addEventListener('DOMContentLoaded', () => {
  // Si init() falla antes de que el router decida la sección, liberamos el bloqueo
  // anti-flash de index.html para no dejar la página trabada en el loader.
  init().catch((err) => {
    console.error('Error inicializando la app:', err);
    document.documentElement.classList.remove('route-boot');
  });
});

async function init() {
  // Inicializar sistema de internacionalizacion
  if (window.I18N) {
    await I18N.init();
  }

  await initializeRegion();

  // Obtener año actual del servidor y actualizar título
  await updateCurrentYear();

  // Cachear elementos del DOM
  cacheElements();
  if (elements.regionFilter) elements.regionFilter.value = currentRegion;

  // Verificar parametros de URL
  const urlParams = new URLSearchParams(window.location.search);
  const authSuccess = urlParams.get('auth');
  const error = urlParams.get('error');
  const spotifyError = urlParams.get('spotify_error');

  // Limpiar URL
  if (authSuccess || error || spotifyError) {
    window.history.replaceState({}, document.title, spotifyError ? '/preferences' : '/');
  }

  if (error) {
    showError(getErrorMessage(error));
    return;
  }

  // Event listeners
  setupEventListeners();

  // Verificar si hay usuario logueado. Los botones quedan activos mientras
  // responde /auth/me, incluso si esa consulta tarda o falla.
  await checkAuth();
  if (spotifyError && elements.spotifyFeedback) {
    showSpotifyFeedback(spotifyErrorToTranslationKey(spotifyError));
  }

  // Escuchar cambios de idioma para re-renderizar contenido dinamico
  window.addEventListener('languageChanged', handleLanguageChange);
}

// Respeta la elección previa; en la primera visita usa el país que Vercel
// detecta por IP. La zona horaria permite una inferencia local sin enviar la
// IP a un proveedor externo. Si no hay señal reconocible, se muestra USA.
async function initializeRegion() {
  let savedRegion = '';
  try {
    savedRegion = localStorage.getItem('festivalMatchRegion') || '';
    preferredCountry = localStorage.getItem('festivalMatchCountry') || '';
    if (['global', 'europe', 'usa', 'latam'].includes(savedRegion)) {
      currentRegion = savedRegion;
    }
  } catch (err) {
    // El almacenamiento puede estar deshabilitado; continuar con detección.
  }

  try {
    const response = await fetch('/api/region-default');
    if (response.ok) {
      const data = await response.json();
      detectedCountry = /^[A-Z]{2}$/.test(data.country || '') ? data.country : '';
      if (!savedRegion && ['europe', 'usa', 'latam'].includes(data.region)) {
        currentRegion = data.region;
        return;
      }
      if (savedRegion) return;
    }
  } catch (err) {
    // En offline o en una versión vieja del backend, usar la zona horaria.
  }

  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
  const latamTimezone = /^(America\/(Argentina|Buenos_Aires|Santiago|Sao_Paulo|Bogota|Lima|Mexico_City|Montevideo|Asuncion|La_Paz|Caracas|Guayaquil|Panama|Costa_Rica|Guatemala|Tegucigalpa|Managua|El_Salvador|Santo_Domingo|Havana|Puerto_Rico))/.test(timezone);
  if (!savedRegion) currentRegion = latamTimezone
    ? 'latam'
    : 'usa';
}

function cacheElements() {
  elements.landing = document.getElementById('landing');
  elements.loading = document.getElementById('loading');
  elements.preferences = document.getElementById('preferences');
  elements.results = document.getElementById('results');
  elements.error = document.getElementById('error');

  elements.googleBtn = document.getElementById('google-btn');
  elements.demoBtn = document.getElementById('demo-btn');
  elements.retryBtn = document.getElementById('retry-btn');
  elements.viewFestivalsBtn = document.getElementById('view-festivals-btn');

  // User menu dropdown
  elements.userMenu = document.getElementById('user-menu');
  elements.userMenuToggle = document.getElementById('user-menu-toggle');
  elements.userDropdown = document.getElementById('user-dropdown');
  elements.userName = document.getElementById('user-name');

  elements.artistSearch = document.getElementById('artist-search');
  elements.searchResults = document.getElementById('search-results');
  elements.myArtists = document.getElementById('my-artists');
  elements.genreSelector = document.getElementById('genre-selector');
  elements.myGenres = document.getElementById('my-genres');

  // Festival favorites search
  elements.festivalSearch = document.getElementById('festival-search');
  elements.festivalSearchResults = document.getElementById('festival-search-results');
  elements.myFestivals = document.getElementById('my-festivals');

  elements.artistsList = document.getElementById('artists-list');
  elements.festivalsGrid = document.getElementById('festivals-grid');
  elements.errorMessage = document.getElementById('error-message');

  // Tabs
  elements.tabs = document.querySelectorAll('.tab');
  elements.tabFestivals = document.getElementById('tab-festivals');
  elements.tabArtists = document.getElementById('tab-artists');
  elements.artistSearchTab = document.getElementById('artist-search-tab');
  elements.searchResultsTab = document.getElementById('search-results-tab');
  elements.artistsTours = document.getElementById('artists-tours');

  // Calendar view
  elements.viewBtns = document.querySelectorAll('.view-btn');
  elements.festivalsListView = document.getElementById('festivals-list-view');
  elements.festivalsTableView = document.getElementById('festivals-table-view');
  elements.festivalsTableTbody = document.getElementById('festivals-table-tbody');
  elements.festivalsCalendarView = document.getElementById('festivals-calendar-view');
  elements.calendarGrid = document.getElementById('calendar-grid');
  elements.calendarMonthTitle = document.getElementById('calendar-month-title');
  elements.calendarLegend = document.getElementById('calendar-legend');
  elements.prevMonth = document.getElementById('prev-month');
  elements.nextMonth = document.getElementById('next-month');

  // Region selector
  // Region selector
  elements.regionFilter = document.getElementById('region-filter');

  // Cascade filters
  elements.countryFilter = document.getElementById('country-filter');
  elements.cityFilter = document.getElementById('city-filter');
  elements.festivalCatalogSearch = document.getElementById('festival-catalog-search');

  // Last.fm
  elements.lastfmUsername = document.getElementById('lastfm-username');
  elements.lastfmLoadBtn = document.getElementById('lastfm-load-btn');
  elements.lastfmSuggestions = document.getElementById('lastfm-suggestions');
  elements.lastfmToggle = document.getElementById('lastfm-toggle');
  elements.lastfmSection = document.querySelector('.lastfm-section.collapsible');

  // Spotify
  elements.spotifyConnectBtn = document.getElementById('spotify-connect-btn');
  elements.spotifyImportBtn = document.getElementById('spotify-import-btn');
  elements.spotifyDisconnectBtn = document.getElementById('spotify-disconnect-btn');
  elements.spotifyFeedback = document.getElementById('spotify-feedback');
  elements.spotifySuggestions = document.getElementById('spotify-suggestions');
  elements.spotifyToggleBtn = document.getElementById('spotify-toggle-suggestions');

  // Suggest Festival Modal
  elements.suggestFestivalBtn = document.getElementById('suggest-festival-btn');
  elements.suggestModal = document.getElementById('suggest-modal');
  elements.suggestModalClose = document.getElementById('suggest-modal-close');
  elements.suggestForm = document.getElementById('suggest-festival-form');
  elements.suggestCancel = document.getElementById('suggest-cancel');
  elements.suggestSuccess = document.getElementById('suggest-success');
  elements.suggestCloseSuccess = document.getElementById('suggest-close-success');
  elements.suggestModalBackdrop = document.querySelector('#suggest-modal .modal-backdrop');

  // Admin
  elements.tabAdmin = document.querySelector('.tab-admin');
  elements.tabAdminContent = document.getElementById('tab-admin');
  elements.adminSuggestions = document.getElementById('admin-suggestions');
  elements.adminFilterBtns = document.querySelectorAll('.admin-filter-btn[data-status]');
  elements.adminTabBtns = document.querySelectorAll('.admin-tab-btn');
  elements.adminSuggestionsSection = document.getElementById('admin-suggestions-section');
  elements.adminProposalsSection = document.getElementById('admin-proposals-section');
  elements.adminProposals = document.getElementById('admin-proposals');
  elements.adminProposalsPendingBadge = document.getElementById('admin-proposals-pending-badge');
  elements.adminProposalFilterBtns = document.querySelectorAll('[data-proposal-status]');
  elements.adminFactsSection = document.getElementById('admin-facts-section');
  elements.adminFacts = document.getElementById('admin-facts');
  elements.adminFactFilterBtns = document.querySelectorAll('[data-fact-status]');
  elements.adminFestivalsSection = document.getElementById('admin-festivals-section');
  elements.adminFestivalsTbody = document.getElementById('admin-festivals-tbody');
  elements.adminFestivalsCount = document.getElementById('admin-festivals-count');
  elements.adminFestivalsSearch = document.getElementById('admin-festivals-search');
  elements.adminFlyersSection = document.getElementById('admin-flyers-section');
  elements.adminMetricsSection = document.getElementById('admin-metrics-section');
  elements.adminMetricsSummary = document.getElementById('admin-metrics-summary');
  elements.adminMetricsContent = document.getElementById('admin-metrics-content');
  elements.adminMetricsRangeBtns = document.querySelectorAll('[data-metrics-days]');
  elements.adminMetricsRoleChecks = document.querySelectorAll('[data-metrics-role]');
  elements.adminAiSection = document.getElementById('admin-ai-section');
  elements.adminAiCurrent = document.getElementById('admin-ai-current');
  elements.adminAiSearch = document.getElementById('admin-ai-search');
  elements.adminAiRefresh = document.getElementById('admin-ai-refresh');
  elements.adminAiCatalogNote = document.getElementById('admin-ai-catalog-note');
  elements.adminAiList = document.getElementById('admin-ai-list');
  elements.adminAiSave = document.getElementById('admin-ai-save');
  elements.adminAiReset = document.getElementById('admin-ai-reset');
  elements.adminAiStatus = document.getElementById('admin-ai-status');
  elements.adminFlyers = document.getElementById('admin-flyers');
  elements.adminFlyersPendingBadge = document.getElementById('admin-flyers-pending-badge');
  elements.flyerManualToggle = document.getElementById('flyer-manual-toggle');
  elements.flyerManualBody = document.getElementById('flyer-manual-body');
  elements.flyerManualFestivalSearch = document.getElementById('flyer-manual-festival-search');
  elements.flyerManualFestivalResults = document.getElementById('flyer-manual-festival-results');
  elements.flyerManualUrl = document.getElementById('flyer-manual-url');
  elements.flyerManualUrlSave = document.getElementById('flyer-manual-url-save');
  elements.flyerManualFile = document.getElementById('flyer-manual-file');
  elements.flyerManualUpload = document.getElementById('flyer-manual-upload');
  elements.flyerManualExtract = document.getElementById('flyer-manual-extract');
  elements.flyerManualPreview = document.getElementById('flyer-manual-preview');
  elements.flyerManualStatus = document.getElementById('flyer-manual-status');
  elements.adminUsersSection = document.getElementById('admin-users-section');
  elements.adminUsersTbody = document.getElementById('admin-users-tbody');
  elements.adminUsersCount = document.getElementById('admin-users-count');
  elements.adminUsersSubtabs = document.querySelectorAll('[data-users-tab]');
  elements.adminUsersListSection = document.getElementById('admin-users-list-section');
  elements.adminNewsletterSection = document.getElementById('admin-newsletter-section');
  elements.adminNewsletterTbody = document.getElementById('admin-newsletter-tbody');
  elements.adminNewsletterCount = document.getElementById('admin-newsletter-count');
  elements.adminNewsletterStatus = document.getElementById('admin-newsletter-status');
  elements.adminNewsletterTest = document.getElementById('admin-newsletter-test');
  elements.adminNewsletterPreview = document.getElementById('admin-newsletter-preview');
  elements.adminUsersTabCount = document.getElementById('admin-users-tab-count');
  elements.adminSuggestionsTabCount = document.getElementById('admin-suggestions-tab-count');

  // Edit Festival Modal
  elements.editFestivalModal = document.getElementById('edit-festival-modal');
  elements.editFestivalForm = document.getElementById('edit-festival-form');
  elements.editFestivalModalClose = document.getElementById('edit-festival-modal-close');
  elements.editFestivalCancel = document.getElementById('edit-festival-cancel');
  elements.editFestivalId = document.getElementById('edit-festival-id');
  elements.editFestivalName = document.getElementById('edit-festival-name');
  elements.editFestivalCountry = document.getElementById('edit-festival-country');
  elements.editFestivalCity = document.getElementById('edit-festival-city');
  elements.editFestivalDates = document.getElementById('edit-festival-dates');
  elements.editFestivalWebsite = document.getElementById('edit-festival-website');
  elements.editFestivalLineupSource = document.getElementById('edit-festival-lineup-source');
  elements.editFestivalLineupSourceLink = document.getElementById('edit-festival-lineup-source-link');
  elements.editFestivalStatus = document.getElementById('edit-festival-status');
  elements.editFestivalInstagram = document.getElementById('edit-festival-instagram');
  elements.editFestivalFlyer = document.getElementById('edit-festival-flyer');
  elements.editFestivalFlyerPreview = document.getElementById('edit-festival-flyer-preview');
  elements.editFestivalFlyerWidth = document.getElementById('edit-festival-flyer-width');
  elements.editFestivalFlyerWidthValue = document.getElementById('edit-festival-flyer-width-value');
  elements.editFestivalFlyerWidthDefault = document.getElementById('edit-festival-flyer-width-default');
  elements.editFestivalExtractFlyer = document.getElementById('edit-festival-extract-flyer');
  elements.editFestivalTickets = document.getElementById('edit-festival-tickets');

  // Lineup Rollover Modal (Admin)
  elements.lineupRolloverBtn = document.getElementById('admin-lineup-rollover-btn');
  elements.lineupRolloverModal = document.getElementById('lineup-rollover-modal');
  elements.lineupRolloverModalClose = document.getElementById('lineup-rollover-modal-close');
  elements.lineupRolloverCancel = document.getElementById('lineup-rollover-cancel');
  elements.lineupRolloverConfirm = document.getElementById('lineup-rollover-confirm');
  elements.lineupRolloverPreview = document.getElementById('lineup-rollover-preview');

  // Edit User Modal
  elements.editUserModal = document.getElementById('edit-user-modal');
  elements.editUserForm = document.getElementById('edit-user-form');
  elements.editUserModalClose = document.getElementById('edit-user-modal-close');
  elements.editUserCancel = document.getElementById('edit-user-cancel');
  elements.editUserId = document.getElementById('edit-user-id');
  elements.editUserEmail = document.getElementById('edit-user-email');
  elements.editUserName = document.getElementById('edit-user-name');
  elements.editUserRole = document.getElementById('edit-user-role');
  elements.editUserLastfm = document.getElementById('edit-user-lastfm');
  elements.editUserPassword = document.getElementById('edit-user-password');

  // Delete User Modal
  elements.deleteUserModal = document.getElementById('delete-user-modal');
  elements.deleteUserModalClose = document.getElementById('delete-user-modal-close');
  elements.deleteUserCancel = document.getElementById('delete-user-cancel');
  elements.deleteUserConfirm = document.getElementById('delete-user-confirm');
  elements.deleteUserEmail = document.getElementById('delete-user-email');

  // Delete My Account (Preferences)
  elements.deleteMyAccountBtn = document.getElementById('delete-my-account-btn');
  elements.deleteMyAccountModal = document.getElementById('delete-my-account-modal');
  elements.deleteMyAccountModalClose = document.getElementById('delete-my-account-modal-close');
  elements.deleteMyAccountCancel = document.getElementById('delete-my-account-cancel');
  elements.deleteMyAccountConfirm = document.getElementById('delete-my-account-confirm');
  elements.deleteMyAccountError = document.getElementById('delete-my-account-error');

  // Detail view
  elements.festivalDetail = document.getElementById('festival-detail');
  elements.festivalDetailContent = document.getElementById('festival-detail-content');
  elements.backToResults = document.getElementById('back-to-results');
}

function setupEventListeners() {
  // Auth tabs
  document.querySelectorAll('.auth-tab').forEach(tab => {
    tab.addEventListener('click', () => switchAuthTab(tab.dataset.auth));
  });

  // Login form
  document.getElementById('login-form')?.addEventListener('submit', handleLogin);

  // Register form
  document.getElementById('register-form')?.addEventListener('submit', handleRegister);

  document.getElementById('logo-home')?.addEventListener('click', (e) => {
    // Cmd (Mac) / Ctrl (Windows) + click: no interceptar. El <a href="/festivals">
    // abre la home en una pestaña nueva como cualquier link.
    if (e.metaKey || e.ctrlKey) return;
    e.preventDefault();
    navigateTo(currentUser || isDemo ? '/festivals' : '/');
  });
  elements.googleBtn?.addEventListener('click', loginWithGoogle);
  elements.demoBtn?.addEventListener('click', startDemo);
  elements.retryBtn?.addEventListener('click', () => navigateTo('/'));
  elements.viewFestivalsBtn?.addEventListener('click', loadUserFestivals);
  elements.backToResults?.addEventListener('click', () => navigateTo('/festivals'));

  // User menu dropdown
  elements.userMenuToggle?.addEventListener('click', () => {
    elements.userDropdown.classList.toggle('open');
  });
  document.getElementById('dropdown-edit-preferences')?.addEventListener('click', () => {
    elements.userDropdown.classList.remove('open');
    navigateTo('/preferences');
  });
  document.getElementById('dropdown-logout')?.addEventListener('click', () => {
    elements.userDropdown.classList.remove('open');
    logout();
  });
  // Cerrar dropdown al hacer click fuera
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.user-menu')) {
      elements.userDropdown?.classList.remove('open');
    }
  });

  // Busqueda de artistas
  elements.artistSearch?.addEventListener('input', handleArtistSearch);
  elements.artistSearch?.addEventListener('focus', () => {
    if (elements.searchResults.innerHTML) {
      elements.searchResults.style.display = 'block';
    }
  });

  // Cerrar resultados al hacer click fuera
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.search-container')) {
      elements.searchResults.style.display = 'none';
      if (elements.searchResultsTab) {
        elements.searchResultsTab.style.display = 'none';
      }
      if (elements.festivalSearchResults) {
        elements.festivalSearchResults.style.display = 'none';
      }
    }
  });

  // Tabs. Los tabs son <button>, así que Cmd/Ctrl+click no abre una pestaña por
  // sí solo: lo resolvemos a mano con la misma ruta que usa el router.
  const TAB_ROUTES = { festivals: '/festivals', artists: '/artists', admin: '/admin' };
  elements.tabs?.forEach(tab => {
    tab.addEventListener('click', (event) => {
      if (event.metaKey || event.ctrlKey) {
        const route = TAB_ROUTES[tab.dataset.tab];
        if (route) {
          event.preventDefault();
          window.open(route, '_blank', 'noopener,noreferrer');
        }
        return;
      }
      switchTab(tab.dataset.tab);
    });
  });

  // Busqueda de artistas en tab
  elements.artistSearchTab?.addEventListener('input', handleArtistSearchTab);
  elements.artistSearchTab?.addEventListener('focus', () => {
    if (elements.searchResultsTab?.innerHTML) {
      elements.searchResultsTab.style.display = 'block';
    }
  });

  // View toggle (Lista/Calendario)
  elements.viewBtns?.forEach(btn => {
    btn.addEventListener('click', () => switchFestivalsView(btn.dataset.view));
  });

  // Calendar navigation
  elements.prevMonth?.addEventListener('click', () => navigateCalendar(-1));
  elements.nextMonth?.addEventListener('click', () => navigateCalendar(1));

  // Region selector (desplegable desde el paso 3)
  elements.regionFilter?.addEventListener('change', (event) => switchRegion(event.target.value));

  // Colapsable de filtros en mobile (09/10): muestra/oculta .global-filters
  elements.filtersToggle = document.getElementById('filters-toggle');
  elements.filtersToggle?.addEventListener('click', () => {
    const panel = document.querySelector('.global-filters');
    const open = panel?.classList.toggle('open');
    elements.filtersToggle.setAttribute('aria-expanded', open ? 'true' : 'false');
  });

  // Paso 6 (09/10): checkbox "solo favoritos". applyFiltersAndRender cubre
  // grilla y calendario pero no la tabla (solo se renderiza al cambiar de
  // vista): si estamos ahi, actualizarla tambien.
  elements.favoritesOnlyCheckbox = document.getElementById('favorites-only-checkbox');
  elements.favoritesOnlyCheckbox?.addEventListener('change', (event) => {
    showFavoritesOnly = event.target.checked;
    applyFiltersAndRender();
    if (elements.festivalsTableView?.classList.contains('active')) {
      renderFestivalsTable(filterFestivals(festivalsData));
    }
  });

  // Cascade filters (Country/City)
  elements.countryFilter?.addEventListener('change', handleCountryChange);
  elements.cityFilter?.addEventListener('change', handleCityChange);
  elements.festivalCatalogSearch?.addEventListener('input', (event) => {
    // Se guarda el texto crudo; la normalización (acentos/mayúsculas) se hace
    // al comparar en filterFestivals(), para no perder lo que escribió el usuario.
    currentFestivalSearch = event.target.value.trim();
    applyFiltersAndRender();
  });

  // Busqueda de festivales favoritos
  elements.festivalSearch?.addEventListener('input', handleFestivalSearch);
  elements.festivalSearch?.addEventListener('focus', () => {
    if (elements.festivalSearchResults?.innerHTML) {
      elements.festivalSearchResults.style.display = 'block';
    }
  });

  // Last.fm
  elements.lastfmLoadBtn?.addEventListener('click', loadLastfmSuggestions);
  elements.lastfmUsername?.addEventListener('keypress', (e) => {
    if (e.key === 'Enter') {
      loadLastfmSuggestions();
    }
  });
  elements.lastfmToggle?.addEventListener('click', toggleLastfmSection);

  // Spotify
  elements.spotifyConnectBtn?.addEventListener('click', () => {
    window.location.href = '/auth/spotify/login';
  });
  elements.spotifyImportBtn?.addEventListener('click', loadSpotifyTopArtists);
  elements.spotifyDisconnectBtn?.addEventListener('click', disconnectSpotify);
  elements.spotifyToggleBtn?.addEventListener('click', toggleSpotifySuggestions);

  // Suggest Festival Modal
  elements.suggestFestivalBtn?.addEventListener('click', openSuggestFestivalModal);
  elements.suggestModalClose?.addEventListener('click', closeSuggestFestivalModal);
  elements.suggestCancel?.addEventListener('click', closeSuggestFestivalModal);
  elements.suggestModalBackdrop?.addEventListener('click', closeSuggestFestivalModal);
  elements.suggestCloseSuccess?.addEventListener('click', closeSuggestFestivalModal);
  elements.suggestForm?.addEventListener('submit', submitFestivalSuggestion);

  // Browser back/forward navigation
  window.addEventListener('popstate', () => {
    navigateTo(window.location.pathname, { skipPush: true });
  });

  // Admin filters
  elements.adminFilterBtns?.forEach(btn => {
    btn.addEventListener('click', () => {
      elements.adminFilterBtns.forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      currentAdminFilter = btn.dataset.status;
      loadAdminSuggestions();
    });
  });

  // Admin tabs (Sugerencias / Propuestas / Festivales / Usuarios)
  elements.adminTabBtns?.forEach(btn => {
    btn.addEventListener('click', () => {
      switchAdminTab(btn.dataset.adminTab);
    });
  });

  // Sub-tabs de Usuarios: Usuarios / Newsletter
  elements.adminUsersSubtabs?.forEach(btn => {
    btn.addEventListener('click', () => switchUsersTab(btn.dataset.usersTab));
  });
  elements.adminNewsletterTbody?.addEventListener('change', handleNewsletterToggle);
  elements.adminNewsletterTest?.addEventListener('click', sendNewsletterTest);
  elements.adminNewsletterPreview?.addEventListener('click', () => {
    window.open('/api/admin/newsletter/preview', '_blank', 'noopener,noreferrer');
  });

  // Admin - filtros y acciones de propuestas de lineup
  elements.adminProposalFilterBtns?.forEach(btn => {
    btn.addEventListener('click', () => {
      elements.adminProposalFilterBtns.forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      currentProposalFilter = btn.dataset.proposalStatus;
      loadAdminProposals();
    });
  });
  elements.adminProposals?.addEventListener('click', handleAdminProposalClick);

  // Admin - filtros y acciones de propuestas de datos
  elements.adminMetricsRangeBtns?.forEach(btn => {
    btn.addEventListener('click', () => {
      const days = Number(btn.dataset.metricsDays);
      if (![7, 30, 90].includes(days)) return;
      currentMetricsDays = days;
      elements.adminMetricsRangeBtns.forEach(b => b.classList.toggle('active', b === btn));
      loadAdminMetrics();
    });
  });

  elements.adminMetricsRoleChecks?.forEach(check => {
    check.addEventListener('change', () => {
      const order = ['anonymous', 'user', 'admin'];
      currentMetricsRoles = order.filter(role => {
        const input = document.querySelector(`[data-metrics-role="${role}"]`);
        return input && input.checked;
      });
      loadAdminMetrics();
    });
  });

  elements.adminFactFilterBtns?.forEach(btn => {
    btn.addEventListener('click', () => {
      elements.adminFactFilterBtns.forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      currentFactFilter = btn.dataset.factStatus;
      loadAdminFacts();
    });
  });
  elements.adminFacts?.addEventListener('click', handleAdminFactClick);

  // Admin - modelo de IA del radar
  elements.adminAiSearch?.addEventListener('input', (event) => {
    adminAiSearch = event.target.value || '';
    renderAdminAiCatalog();
  });
  elements.adminAiRefresh?.addEventListener('click', () => {
    adminAiSelected = null;
    loadAdminAi({ refreshCatalog: true });
  });
  elements.adminAiList?.addEventListener('click', handleAdminAiListClick);
  elements.adminAiSave?.addEventListener('click', saveAdminAiModel);
  elements.adminAiReset?.addEventListener('click', resetAdminAiModel);

  // Admin - buscador de la tabla de Festivales
  elements.adminFestivalsSearch?.addEventListener('input', (event) => {
    currentAdminFestivalSearch = event.target.value;
    renderAdminFestivalsTable();
  });

  // Admin - candidatas a flyer
  elements.adminFlyers?.addEventListener('click', handleFlyerCandidateAction);
  elements.flyerManualUrl?.addEventListener('input', updateFlyerManualPreview);
  elements.flyerManualFile?.addEventListener('change', updateFlyerManualPreview);
  elements.flyerManualFestivalSearch?.addEventListener('input', handleFlyerManualFestivalSearch);
  elements.flyerManualFestivalSearch?.addEventListener('focus', () => {
    renderFlyerManualFestivalResults(elements.flyerManualFestivalSearch.value || '');
  });
  elements.flyerManualUrlSave?.addEventListener('click', saveManualFlyerUrl);
  // Un solo botón: sin archivo abre el picker; con archivo, sube.
  elements.flyerManualUpload?.addEventListener('click', () => {
    if (elements.flyerManualFile?.files?.[0]) {
      uploadManualFlyer();
    } else {
      elements.flyerManualFile?.click();
    }
  });
  // Click en el preview cuando hay archivo: cambiar la imagen elegida.
  elements.flyerManualPreview?.addEventListener('click', () => {
    if (elements.flyerManualFile?.files?.[0]) elements.flyerManualFile.click();
  });
  elements.flyerManualExtract?.addEventListener('click', () => {
    if (flyerManualFestivalId) extractLineupFromFlyer(flyerManualFestivalId);
  });
  elements.flyerManualToggle?.addEventListener('click', toggleFlyerManual);
  // Cerrar el buscador de festival al clickear afuera.
  document.addEventListener('click', (event) => {
    const results = elements.flyerManualFestivalResults;
    if (!results) return;
    if (elements.flyerManualFestivalSearch?.contains(event.target)) return;
    if (results.contains(event.target)) return;
    results.style.display = 'none';
  });

  // Edit Festival Modal
  elements.editFestivalModalClose?.addEventListener('click', closeEditFestivalModal);
  elements.editFestivalCancel?.addEventListener('click', closeEditFestivalModal);
  elements.editFestivalForm?.addEventListener('submit', saveEditFestival);
  elements.editFestivalLineupSource?.addEventListener('input', updateLineupSourcePreview);
  elements.editFestivalFlyer?.addEventListener('input', updateFlyerPreview);
  elements.editFestivalFlyerWidth?.addEventListener('input', () => {
    if (elements.editFestivalFlyerWidthDefault?.checked) {
      elements.editFestivalFlyerWidthDefault.checked = false;
    }
    updateFlyerWidthUI();
  });
  elements.editFestivalFlyerWidthDefault?.addEventListener('change', updateFlyerWidthUI);
  elements.editFestivalExtractFlyer?.addEventListener('click', () => {
    const festivalId = elements.editFestivalId?.value;
    if (festivalId) extractLineupFromFlyer(festivalId, elements.editFestivalExtractFlyer);
  });
  elements.editFestivalModal?.querySelector('.modal-backdrop')?.addEventListener('click', closeEditFestivalModal);

  // Lineup Rollover Modal (Admin)
  elements.lineupRolloverBtn?.addEventListener('click', openLineupRolloverModal);
  elements.lineupRolloverModalClose?.addEventListener('click', closeLineupRolloverModal);
  elements.lineupRolloverCancel?.addEventListener('click', closeLineupRolloverModal);
  elements.lineupRolloverConfirm?.addEventListener('click', confirmLineupRollover);
  elements.lineupRolloverModal?.querySelector('.modal-backdrop')?.addEventListener('click', closeLineupRolloverModal);

  // Edit User Modal
  elements.editUserModalClose?.addEventListener('click', closeEditUserModal);
  elements.editUserCancel?.addEventListener('click', closeEditUserModal);
  elements.editUserForm?.addEventListener('submit', saveEditUser);
  elements.editUserModal?.querySelector('.modal-backdrop')?.addEventListener('click', closeEditUserModal);

  // Delete User Modal
  elements.deleteUserModalClose?.addEventListener('click', closeDeleteUserModal);
  elements.deleteUserCancel?.addEventListener('click', closeDeleteUserModal);
  elements.deleteUserConfirm?.addEventListener('click', confirmDeleteUser);
  elements.deleteUserModal?.querySelector('.modal-backdrop')?.addEventListener('click', closeDeleteUserModal);

  // Delete My Account (Preferences)
  elements.deleteMyAccountBtn?.addEventListener('click', openDeleteMyAccountModal);
  elements.deleteMyAccountModalClose?.addEventListener('click', closeDeleteMyAccountModal);
  elements.deleteMyAccountCancel?.addEventListener('click', closeDeleteMyAccountModal);
  elements.deleteMyAccountConfirm?.addEventListener('click', confirmDeleteMyAccount);
  elements.deleteMyAccountModal?.querySelector('.modal-backdrop')?.addEventListener('click', closeDeleteMyAccountModal);

  // Edit preferences button
}

function toggleLastfmSection() {
  elements.lastfmSection?.classList.toggle('expanded');
}

// ==========================================
// Modal: Sugerir Festival
// ==========================================

function openSuggestFestivalModal() {
  elements.suggestModal.style.display = 'flex';
  elements.suggestForm.style.display = 'block';
  elements.suggestSuccess.style.display = 'none';
  elements.suggestForm.reset();
  document.body.style.overflow = 'hidden';
}

function closeSuggestFestivalModal() {
  elements.suggestModal.style.display = 'none';
  document.body.style.overflow = '';
}

async function submitFestivalSuggestion(e) {
  e.preventDefault();

  const festivalName = document.getElementById('suggest-name').value.trim();
  const country = document.getElementById('suggest-country').value;
  const city = document.getElementById('suggest-city').value.trim();
  const datesInfo = document.getElementById('suggest-dates').value.trim();
  const website = document.getElementById('suggest-website').value.trim();

  if (!festivalName || !country || !city) {
    return;
  }

  try {
    const response = await fetch('/api/festival-suggestions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ festivalName, country, city, datesInfo, website })
    });

    if (response.ok) {
      // Mostrar mensaje de éxito
      elements.suggestForm.style.display = 'none';
      elements.suggestSuccess.style.display = 'flex';
    } else {
      const data = await response.json();
      alert(data.error || 'Error al enviar la sugerencia');
    }
  } catch (err) {
    console.error('Error submitting festival suggestion:', err);
    alert('Error al enviar la sugerencia. Intenta de nuevo.');
  }
}

// ==========================================
// Admin Panel
// ==========================================

async function checkUserRole() {
  if (isDemo || !currentUser) {
    isUserAdmin = false;
    userRole = 'user';
    return;
  }

  try {
    const response = await fetch('/api/user/role', { credentials: 'include' });
    const data = await response.json();
    userRole = data.role;
    isUserAdmin = data.isAdmin;

    // Mostrar/ocultar tab de admin
    if (elements.tabAdmin) {
      elements.tabAdmin.style.display = isUserAdmin ? 'block' : 'none';
    }
  } catch (err) {
    console.error('Error checking user role:', err);
    isUserAdmin = false;
  }
}

async function loadAdminSuggestions() {
  if (!isUserAdmin) return;

  elements.adminSuggestions.innerHTML = `
    <div class="admin-loading">
      <div class="mini-loader"></div>
      <span>Cargando sugerencias...</span>
    </div>
  `;

  try {
    const url = currentAdminFilter
      ? `/api/admin/suggestions?status=${currentAdminFilter}`
      : '/api/admin/suggestions';

    const response = await fetch(url, { credentials: 'include' });
    const data = await response.json();

    renderAdminSuggestions(data.suggestions);
  } catch (err) {
    console.error('Error loading admin suggestions:', err);
    elements.adminSuggestions.innerHTML = `
      <div class="admin-error">Error al cargar sugerencias</div>
    `;
  }
}

function renderAdminSuggestions(suggestions) {
  if (!suggestions || suggestions.length === 0) {
    elements.adminSuggestions.innerHTML = `
      <div class="admin-empty">No hay sugerencias ${currentAdminFilter ? currentAdminFilter : ''}</div>
    `;
    return;
  }

  const countryNames = {
    'US': 'Estados Unidos', 'AR': 'Argentina', 'BR': 'Brasil', 'CL': 'Chile',
    'CO': 'Colombia', 'MX': 'Mexico', 'ES': 'Espana', 'DE': 'Alemania',
    'BE': 'Belgica', 'DK': 'Dinamarca', 'FI': 'Finlandia', 'GB': 'Reino Unido',
    'HR': 'Croacia', 'HU': 'Hungria', 'NL': 'Paises Bajos', 'PL': 'Polonia', 'PT': 'Portugal'
  };

  const html = suggestions.map(s => {
    const countryName = countryNames[s.country] || s.country;
    const statusClass = s.status === 'approved' ? 'status-approved' : s.status === 'rejected' ? 'status-rejected' : 'status-pending';
    const statusText = s.status === 'approved' ? 'Aprobada' : s.status === 'rejected' ? 'Rechazada' : 'Pendiente';

    return `
      <div class="admin-suggestion-card" data-id="${s.id}">
        <div class="suggestion-info">
          <h4>${escapeHtml(s.festival_name)}</h4>
          <p class="suggestion-location">${escapeHtml(s.city)}, ${countryName}</p>
          ${s.dates_info ? `<p class="suggestion-dates">${escapeHtml(s.dates_info)}</p>` : ''}
          ${s.website ? `<a href="${escapeHtml(s.website)}" target="_blank" class="suggestion-website">${escapeHtml(s.website)}</a>` : ''}
          <p class="suggestion-user">Sugerido por: ${s.user_name || 'Anonimo'}</p>
          <p class="suggestion-date">${new Date(s.created_at).toLocaleDateString('es-ES')}</p>
        </div>
        <div class="suggestion-status">
          <span class="status-badge ${statusClass}">${statusText}</span>
        </div>
        ${s.status === 'pending' ? `
          <div class="suggestion-actions">
            <button class="btn-approve" onclick="approveSuggestion(${s.id})">Aprobar</button>
            <button class="btn-reject" onclick="rejectSuggestion(${s.id})">Rechazar</button>
          </div>
        ` : ''}
      </div>
    `;
  }).join('');

  elements.adminSuggestions.innerHTML = html;
}

async function approveSuggestion(id) {
  try {
    const response = await fetch(`/api/admin/suggestions/${id}/approve`, {
      method: 'POST',
      credentials: 'include'
    });

    const data = await response.json();

    if (response.ok) {
      // Mostrar mensaje segun el resultado
      alert(data.message);
      loadAdminSuggestions();
      // Aprobar puede crear un festival: el conteo de sugerencias cambia.
      loadAdminTabCounts();
    } else {
      alert(data.error || 'Error al aprobar la sugerencia');
    }
  } catch (err) {
    console.error('Error approving suggestion:', err);
    alert('Error al aprobar la sugerencia');
  }
}

async function rejectSuggestion(id) {
  if (!confirm('¿Rechazar esta sugerencia?')) return;

  try {
    const response = await fetch(`/api/admin/suggestions/${id}/reject`, {
      method: 'POST',
      credentials: 'include'
    });

    if (response.ok) {
      loadAdminSuggestions();
      loadAdminTabCounts();
    }
  } catch (err) {
    console.error('Error rejecting suggestion:', err);
    alert('Error al rechazar la sugerencia');
  }
}

// ==========================================
// Admin - Propuestas del radar de lineups (paso 15)
// ==========================================

const PROPOSAL_STATUS_LABELS = {
  pending: 'Pendiente',
  approved: 'Aprobada',
  rejected: 'Rechazada',
  superseded: 'Reemplazada'
};

// Mismos códigos que guarda `festivals.tickets_status` (migración 023).
const TICKET_STATUS_LABELS = {
  on_sale: 'A la venta',
  presale: 'Preventa',
  sold_out: 'Agotadas',
  coming_soon: 'Próximamente'
};

function formatProposalDate(value) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString('es-ES', { dateStyle: 'medium', timeStyle: 'short' });
}

// Contadores de los tabs "Usuarios" y "Sugerencias".
//
// Usuarios: siempre el número, en texto plano (`Usuarios: 5`). Es un dato
// informativo, no una tarea pendiente.
// Sugerencias: el número solo se pinta como píldora lima si hay pendientes
// (> 0), igual que el tab de propuestas de lineup. En 0 queda como texto plano,
// que es lo que se quiere ver cuando no hay nada por revisar.
function updateAdminTabCounts(counts) {
  const users = Number(counts && counts.users);
  if (elements.adminUsersTabCount && Number.isFinite(users)) {
    elements.adminUsersTabCount.textContent = String(users);
  }

  const pending = Number(counts && counts.suggestions && counts.suggestions.pending);
  const suggestionsEl = elements.adminSuggestionsTabCount;
  if (!suggestionsEl || !Number.isFinite(pending)) return;

  suggestionsEl.textContent = String(pending);
  suggestionsEl.classList.toggle('admin-tab-count', pending > 0);
  suggestionsEl.classList.toggle('admin-tab-count-plain', pending <= 0);
}

async function loadAdminTabCounts() {
  if (!isUserAdmin) return;

  try {
    const response = await fetch('/api/admin/counts', { credentials: 'include' });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Error al contar');
    updateAdminTabCounts(data);
  } catch (err) {
    // Los contadores son informativos: si fallan, el panel sigue funcionando.
    console.error('Error loading admin tab counts:', err);
  }
}

// ==========================================
// Admin - Métricas de interés por festival
// ==========================================

function renderAdminMetrics(data) {
  if (!elements.adminMetricsSummary || !elements.adminMetricsContent) return;

  const totals = data.totals || {};
  const cards = [
    { label: 'Vistas de ficha', value: Number(totals.festivalViews) || 0 },
    { label: 'Clics en entradas', value: Number(totals.ticketClicks) || 0 },
    { label: 'Clics en sitio oficial', value: Number(totals.websiteClicks) || 0 },
    { label: 'Total', value: Number(totals.all) || 0 }
  ];
  elements.adminMetricsSummary.innerHTML = cards.map(card => `
    <div class="metrics-card">
      <span class="metrics-card-label">${escapeHtml(card.label)}</span>
      <strong class="metrics-card-value">${card.value.toLocaleString('es-ES')}</strong>
    </div>
  `).join('');

  const festivals = Array.isArray(data.festivals) ? data.festivals : [];
  if (!festivals.length) {
    elements.adminMetricsContent.innerHTML = `
      <div class="admin-empty">
        Todavía no hay métricas en los últimos ${Number(data.days) || currentMetricsDays} días.
      </div>
    `;
    return;
  }

  const maxTotal = Math.max(...festivals.map(f => Number(f.total) || 0), 1);
  const rows = festivals.map(festival => {
    const total = Number(festival.total) || 0;
    const width = Math.max(2, Math.round((total / maxTotal) * 100));
    return `
      <tr>
        <td>
          <a class="admin-festival-link" href="/festival/${encodeURIComponent(festival.festivalId)}"
             target="_blank" rel="noopener noreferrer">
            <strong>${escapeHtml(festival.festivalName || festival.festivalId)}</strong>
          </a>
          <span class="metrics-festival-dates">${escapeHtml(festival.dates || '')}</span>
        </td>
        <td class="metrics-number-cell">${(Number(festival.festivalViews) || 0).toLocaleString('es-ES')}</td>
        <td class="metrics-number-cell">${(Number(festival.ticketClicks) || 0).toLocaleString('es-ES')}</td>
        <td class="metrics-number-cell">${(Number(festival.websiteClicks) || 0).toLocaleString('es-ES')}</td>
        <td class="metrics-total-cell">
          <strong>${total.toLocaleString('es-ES')}</strong>
          <div class="metrics-bar"><span style="width: ${width}%"></span></div>
        </td>
      </tr>
    `;
  }).join('');

  elements.adminMetricsContent.innerHTML = `
    <div class="metrics-table-container">
      <table class="admin-festivals-table metrics-table">
        <thead>
          <tr>
            <th>Festival</th>
            <th>Vistas ficha</th>
            <th>Clics entradas</th>
            <th>Clics sitio oficial</th>
            <th>Total</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    </div>
  `;
}

async function loadAdminMetrics() {
  if (!isUserAdmin || !elements.adminMetricsContent) return;

  if (currentMetricsRoles.length === 0) {
    elements.adminMetricsSummary.innerHTML = '';
    elements.adminMetricsContent.innerHTML = `
      <div class="admin-empty">Seleccioná al menos un rol para ver las métricas.</div>
    `;
    return;
  }

  elements.adminMetricsSummary.innerHTML = '';
  elements.adminMetricsContent.innerHTML = `
    <div class="admin-loading">
      <div class="mini-loader"></div>
      <span>Cargando métricas...</span>
    </div>
  `;

  const rolesParam = encodeURIComponent(currentMetricsRoles.join(','));
  try {
    const response = await fetch(
      `/api/admin/festival-metrics?days=${currentMetricsDays}&roles=${rolesParam}`,
      { credentials: 'include' }
    );
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Error al cargar métricas');
    renderAdminMetrics(data);
  } catch (err) {
    console.error('Error loading festival metrics:', err);
    elements.adminMetricsContent.innerHTML = `
      <div class="admin-error">${escapeHtml(err.message || 'Error al cargar métricas')}</div>
    `;
  }
}

// ==========================================
// Admin - Modelo de IA del radar (22/12/2026)
// ==========================================
// El modelo elegido se guarda en app_settings y lo leen los extractores. El
// catálogo sale de OpenRouter (endpoint del backend, con caché de 10 min) y ya
// viene filtrado a modelos con visión y response_format. El precio es USD por
// token en OpenRouter; en el panel se muestra por 1M de tokens.

function formatAiPricePerMillion(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return '—';
  const perMillion = number * 1e6;
  if (perMillion === 0) return '$0';
  const digits = perMillion >= 1 ? 2 : perMillion >= 0.01 ? 3 : 5;
  return '$' + perMillion.toFixed(digits).replace(/\.?0+$/, '');
}

function formatAiPricing(pricing) {
  if (!pricing || typeof pricing !== 'object') return 'precio no informado';
  const prompt = formatAiPricePerMillion(pricing.prompt);
  const completion = formatAiPricePerMillion(pricing.completion);
  if (prompt === '—' && completion === '—') return 'precio no informado';
  return `${prompt} entrada / ${completion} salida por 1M tokens`;
}

function adminAiSourceLabel(source) {
  if (source === 'panel') return 'elegido en el panel';
  if (source === 'env') return 'variable de entorno LINEUP_AI_MODEL';
  return 'default del código';
}

function renderAdminAiCatalog() {
  if (!elements.adminAiList) return;
  const note = elements.adminAiCatalogNote;
  const list = elements.adminAiList;

  if (adminAiCatalogLoading) {
    if (note) note.textContent = 'Consultando modelos disponibles en OpenRouter...';
    list.innerHTML = `
      <div class="admin-loading">
        <div class="mini-loader"></div>
        <span>Cargando catálogo...</span>
      </div>
    `;
    updateAdminAiActions();
    return;
  }
  if (adminAiCatalogError) {
    if (note) note.textContent = '';
    list.innerHTML = `<div class="admin-error">${escapeHtml(adminAiCatalogError)}</div>`;
    updateAdminAiActions();
    return;
  }
  const models = adminAiCatalog && Array.isArray(adminAiCatalog.models) ? adminAiCatalog.models : [];
  if (!models.length) {
    if (note) note.textContent = '';
    list.innerHTML = '<div class="admin-empty">OpenRouter no devolvió modelos compatibles.</div>';
    updateAdminAiActions();
    return;
  }

  const query = String(adminAiSearch || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
  const filtered = models.filter((model) => {
    if (!query) return true;
    const haystack = `${model.id || ''} ${model.label || ''}`.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    return haystack.includes(query);
  });
  const MAX_VISIBLE = 100;
  const visible = filtered.slice(0, MAX_VISIBLE);
  const currentModel = adminAiState && adminAiState.current ? adminAiState.current.model : null;

  if (note) {
    const countText = query
      ? `${filtered.length} de ${models.length} modelos compatibles coinciden con la búsqueda.`
      : `${models.length} modelos compatibles con el radar (requieren visión y response_format).`;
    const limitText = filtered.length > MAX_VISIBLE ? ` Mostrando los primeros ${MAX_VISIBLE}: afiná la búsqueda.` : '';
    note.textContent = `${countText}${limitText}`;
  }

  if (!filtered.length) {
    list.innerHTML = '<div class="admin-empty">Ningún modelo coincide con la búsqueda.</div>';
    updateAdminAiActions();
    return;
  }

  list.innerHTML = visible.map((model) => {
    const isCurrent = currentModel === model.id;
    const isSelected = adminAiSelected === model.id;
    return `
      <button type="button" class="admin-ai-option${isSelected ? ' selected' : ''}${isCurrent ? ' current' : ''}"
        data-ai-model="${escapeHtml(model.id)}" aria-pressed="${isSelected ? 'true' : 'false'}">
        <span class="admin-ai-option-main">
          <strong>${escapeHtml(model.label || model.id)}</strong>
          <code>${escapeHtml(model.id)}</code>
        </span>
        <span class="admin-ai-option-meta">
          ${isCurrent ? '<span class="admin-ai-badge admin-ai-badge-current">Actual</span>' : ''}
          ${model.vision ? '<span class="admin-ai-badge">Visión</span>' : ''}
          ${model.structuredOutputs ? '<span class="admin-ai-badge">Structured</span>' : ''}
          <span class="admin-ai-option-price">${escapeHtml(formatAiPricing(model.pricing))}</span>
        </span>
      </button>
    `;
  }).join('');
  updateAdminAiActions();
}

function updateAdminAiActions() {
  const currentModel = adminAiState && adminAiState.current ? adminAiState.current.model : null;
  if (elements.adminAiSave) {
    elements.adminAiSave.disabled = !adminAiSelected
      || !adminAiCatalog
      || !Array.isArray(adminAiCatalog.models)
      || adminAiSelected === currentModel;
  }
  if (elements.adminAiReset) {
    elements.adminAiReset.disabled = !adminAiState || !adminAiState.current || adminAiState.current.source === 'default';
  }
  const status = elements.adminAiStatus;
  if (!status) return;
  if (adminAiStatusMessage) {
    status.textContent = adminAiStatusMessage.text;
    status.className = `admin-ai-status${adminAiStatusMessage.type ? ` ${adminAiStatusMessage.type}` : ''}`;
    return;
  }
  if (adminAiSelected && adminAiSelected !== currentModel && adminAiCatalog && Array.isArray(adminAiCatalog.models)) {
    const selected = adminAiCatalog.models.find((model) => model.id === adminAiSelected);
    status.textContent = `Seleccionado sin guardar: ${selected ? selected.label : adminAiSelected}`;
    status.className = 'admin-ai-status';
    return;
  }
  status.textContent = '';
  status.className = 'admin-ai-status';
}

function renderAdminAi() {
  if (!elements.adminAiCurrent) return;

  if (!adminAiState) {
    elements.adminAiCurrent.innerHTML = adminAiCatalogLoading
      ? '<div class="admin-loading"><div class="mini-loader"></div><span>Cargando configuración...</span></div>'
      : '';
    renderAdminAiCatalog();
    return;
  }

  const current = adminAiState.current || {};
  const fallback = adminAiState.fallback || {};
  const updated = current.updatedAt
    ? ` · actualizado ${new Date(current.updatedAt).toLocaleString('es-ES')}`
    : '';
  const resetText = fallback.model && current.source !== 'default'
    ? `<span>Si se resetea: ${escapeHtml(fallback.model)}</span>`
    : '';
  const keyWarning = adminAiState.hasKey
    ? ''
    : '<p class="admin-ai-warning">Falta OPENROUTER_API_KEY en el servidor: las extracciones van a fallar hasta cargarla.</p>';

  elements.adminAiCurrent.innerHTML = `
    <div class="admin-ai-card">
      <span class="admin-ai-card-label">Modelo activo</span>
      <strong class="admin-ai-card-name">${escapeHtml(current.label || current.model || '—')}</strong>
      <code class="admin-ai-card-id">${escapeHtml(current.model || '—')}</code>
      <div class="admin-ai-card-meta">
        <span>Origen: ${escapeHtml(adminAiSourceLabel(current.source))}${escapeHtml(updated)}</span>
        <span>Precio: ${escapeHtml(formatAiPricing(current.pricing))}</span>
        ${resetText}
      </div>
      ${keyWarning}
    </div>
  `;

  renderAdminAiCatalog();
}

function handleAdminAiListClick(event) {
  const option = event.target.closest('[data-ai-model]');
  if (!option) return;
  adminAiSelected = option.dataset.aiModel || null;
  adminAiStatusMessage = null;
  renderAdminAiCatalog();
}

async function loadAdminAi({ refreshCatalog = false } = {}) {
  if (!isUserAdmin || !elements.adminAiSection) return;

  adminAiStatusMessage = null;
  const needsCatalog = !adminAiCatalog || refreshCatalog || Boolean(adminAiCatalogError);
  adminAiCatalogLoading = needsCatalog;
  renderAdminAi();

  const statePromise = fetch('/api/admin/ai-model', { credentials: 'include' })
    .then(async (response) => ({ ok: response.ok, data: await response.json().catch(() => ({})) }))
    .catch((err) => ({ ok: false, data: { error: err.message || 'Error de red' } }));
  const catalogPromise = needsCatalog
    ? fetch(`/api/admin/ai-models${refreshCatalog ? '?refresh=1' : ''}`, { credentials: 'include' })
      .then(async (response) => ({ ok: response.ok, data: await response.json().catch(() => ({})) }))
      .catch((err) => ({ ok: false, data: { error: err.message || 'Error de red' } }))
    : Promise.resolve(null);

  const [stateResult, catalogResult] = await Promise.all([statePromise, catalogPromise]);
  adminAiCatalogLoading = false;

  if (catalogResult) {
    if (catalogResult.ok) {
      adminAiCatalog = catalogResult.data;
      adminAiCatalogError = null;
    } else {
      adminAiCatalog = null;
      adminAiCatalogError = (catalogResult.data && catalogResult.data.error) || 'No se pudo consultar OpenRouter.';
    }
  }

  if (!stateResult.ok) {
    adminAiState = null;
    adminAiCatalogError = adminAiCatalogError || (stateResult.data && stateResult.data.error) || 'No se pudo leer el modelo de IA.';
    renderAdminAi();
    return;
  }

  adminAiState = stateResult.data;
  const models = (adminAiCatalog && adminAiCatalog.models) || [];
  if (!adminAiSelected || !models.some((model) => model.id === adminAiSelected)) {
    adminAiSelected = (adminAiState.current && adminAiState.current.model) || null;
  }
  renderAdminAi();
}

async function saveAdminAiModel() {
  if (!adminAiSelected || !adminAiState) return;
  adminAiStatusMessage = { type: '', text: 'Guardando modelo...' };
  if (elements.adminAiSave) elements.adminAiSave.disabled = true;
  updateAdminAiActions();
  try {
    const response = await fetch('/api/admin/ai-model', {
      method: 'PATCH',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: adminAiSelected }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'No se pudo guardar el modelo');
    adminAiState = data;
    adminAiSelected = (data.current && data.current.model) || adminAiSelected;
    adminAiStatusMessage = { type: 'ok', text: 'Modelo guardado. Se usa en la próxima corrida del radar y en "Extraer flyer".' };
    renderAdminAi();
  } catch (err) {
    adminAiStatusMessage = { type: 'error', text: err.message || 'No se pudo guardar el modelo' };
    updateAdminAiActions();
  }
}

async function resetAdminAiModel() {
  if (!adminAiState) return;
  adminAiStatusMessage = { type: '', text: 'Restableciendo...' };
  if (elements.adminAiReset) elements.adminAiReset.disabled = true;
  updateAdminAiActions();
  try {
    const response = await fetch('/api/admin/ai-model', {
      method: 'DELETE',
      credentials: 'include',
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'No se pudo restablecer el modelo');
    adminAiState = data;
    adminAiSelected = (data.current && data.current.model) || adminAiSelected;
    adminAiStatusMessage = { type: 'ok', text: 'Volviste al modelo por defecto.' };
    renderAdminAi();
  } catch (err) {
    adminAiStatusMessage = { type: 'error', text: err.message || 'No se pudo restablecer el modelo' };
    updateAdminAiActions();
  }
}

// Badge con el número de propuestas pendientes en el botón del tab.
// El conteo es global, no depende del filtro activo: el admin tiene que ver
// cuántas le quedan por revisar aunque esté mirando "Aprobadas".
function updateProposalPendingBadge(counts) {
  const badge = elements.adminProposalsPendingBadge;
  if (!badge) return;

  const pending = Number(counts && counts.pending);
  if (!Number.isFinite(pending) || pending <= 0) {
    badge.textContent = '0';
    badge.hidden = true;
    return;
  }

  badge.textContent = String(pending);
  badge.hidden = false;
}

// Pide solo los contadores (sin traer las propuestas) para tener el número del
// badge apenas se abre el panel, antes de que el admin entre al tab.
async function loadProposalPendingCount() {
  if (!isUserAdmin || !elements.adminProposalsPendingBadge) return;

  try {
    const response = await fetch('/api/admin/lineup-proposals?counts=1', {
      credentials: 'include'
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Error al contar propuestas');
    updateProposalPendingBadge(data.counts);
  } catch (err) {
    // El badge es informativo: si falla, el panel funciona igual sin el número.
    console.error('Error loading lineup proposal counts:', err);
  }
}

// Badge del tab "Flyers": candidatas pendientes de confirmar.
function updateFlyerPendingBadge(counts) {
  const badge = elements.adminFlyersPendingBadge;
  if (!badge) return;

  const pending = Number(counts && counts.suggested);
  if (!Number.isFinite(pending) || pending <= 0) {
    badge.textContent = '0';
    badge.hidden = true;
    return;
  }

  badge.textContent = String(pending);
  badge.hidden = false;
}

async function loadFlyerPendingCount() {
  if (!isUserAdmin || !elements.adminFlyersPendingBadge) return;

  try {
    const response = await fetch('/api/admin/flyer-candidates?counts=1', {
      credentials: 'include'
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Error al contar flyers');
    updateFlyerPendingBadge(data.counts);
  } catch (err) {
    // El badge es informativo: si falla, el panel sigue funcionando.
    console.error('Error loading flyer candidate counts:', err);
  }
}

async function loadAdminFlyerCandidates() {
  if (!isUserAdmin || !elements.adminFlyers) return;

  elements.adminFlyers.innerHTML = `
    <div class="admin-loading">
      <div class="mini-loader"></div>
      <span>Cargando flyers sugeridos...</span>
    </div>
  `;

  try {
    const response = await fetch('/api/admin/flyer-candidates?status=suggested', {
      credentials: 'include'
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Error al cargar flyers');

    adminFlyerCandidatesData = Array.isArray(data.candidates) ? data.candidates : [];
    updateFlyerPendingBadge(data.counts);
    renderAdminFlyerCandidates(adminFlyerCandidatesData);
  } catch (err) {
    console.error('Error loading flyer candidates:', err);
    elements.adminFlyers.innerHTML = `
      <div class="admin-error">${escapeHtml(err.message || 'Error al cargar flyers')}</div>
    `;
  }
}

function renderAdminFlyerCandidates(candidates) {
  if (!elements.adminFlyers) return;

  if (!candidates.length) {
    elements.adminFlyers.innerHTML = '<div class="admin-empty">No hay flyers sugeridos.</div>';
    return;
  }

  // Agrupadas por festival: el admin elige una imagen por festival.
  const groups = new Map();
  for (const candidate of candidates) {
    if (!groups.has(candidate.festivalId)) {
      groups.set(candidate.festivalId, {
        name: candidate.festivalName || candidate.festivalId,
        currentFlyer: candidate.festivalFlyer,
        items: []
      });
    }
    groups.get(candidate.festivalId).items.push(candidate);
  }

  const html = Array.from(groups.values()).map(group => `
    <section class="flyer-group">
      <div class="flyer-group-header">
        <h4>${escapeHtml(group.name)}</h4>
        ${group.currentFlyer
          ? `<a class="flyer-current" href="${escapeHtml(group.currentFlyer)}" target="_blank" rel="noopener noreferrer">Flyer actual</a>`
          : '<span class="flyer-current flyer-current-empty">Sin flyer</span>'}
      </div>
      <div class="flyer-candidates-grid">
        ${group.items.map(item => `
          <article class="flyer-candidate-card" data-flyer-id="${item.id}">
            <a class="flyer-candidate-preview" href="${escapeHtml(item.imageUrl)}" target="_blank" rel="noopener noreferrer">
              <img src="${escapeHtml(item.imageUrl)}" alt="Candidata a flyer de ${escapeHtml(group.name)}" loading="lazy">
            </a>
            <div class="flyer-candidate-meta">
              <span class="flyer-score">Score ${Math.round(Number(item.score) || 0)}</span>
              ${Array.isArray(item.reasons) && item.reasons.length
                ? `<ul class="flyer-reasons">${item.reasons.map(reason => `<li>${escapeHtml(reason)}</li>`).join('')}</ul>`
                : ''}
              ${item.sourceUrl
                ? `<a class="flyer-source" href="${escapeHtml(item.sourceUrl)}" target="_blank" rel="noopener noreferrer">Ver fuente</a>`
                : ''}
            </div>
            <div class="flyer-candidate-actions">
              <button type="button" class="btn-reject" data-flyer-action="dismiss">Descartar</button>
              <button type="button" class="btn-approve" data-flyer-action="confirm">Usar este flyer</button>
            </div>
          </article>
        `).join('')}
      </div>
    </section>
  `).join('');

  elements.adminFlyers.innerHTML = html;
}

async function handleFlyerCandidateAction(event) {
  const button = event.target.closest('[data-flyer-action]');
  if (!button) return;
  const card = button.closest('[data-flyer-id]');
  if (!card) return;

  const id = Number(card.dataset.flyerId);
  if (!Number.isInteger(id) || id <= 0) return;

  const action = button.dataset.flyerAction;
  if (action === 'confirm' && !confirm('¿Publicar este flyer en la ficha del festival?')) return;

  const originalText = button.textContent;
  button.disabled = true;
  button.textContent = action === 'confirm' ? 'Publicando...' : 'Descartando...';

  try {
    const response = await fetch(`/api/admin/flyer-candidates/${id}/${action}`, {
      method: 'POST',
      credentials: 'include'
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Error al actualizar el flyer');

    await loadAdminFlyerCandidates();
    loadFlyerPendingCount();
    if (action === 'confirm') {
      // Refrescar el cache de festivales para que el modal y el formulario
      // manual vean el flyer nuevo.
      await loadAdminFestivals();
      updateManualExtractButton();
    }
  } catch (err) {
    alert(err.message || 'Error al actualizar el flyer');
    button.disabled = false;
    button.textContent = originalText;
  }
}

// ---------------------------------------------------------------------------
// Flyer manual: URL o imagen desde la PC (Supabase Storage)
// ---------------------------------------------------------------------------

function toggleFlyerManual() {
  const toggle = elements.flyerManualToggle;
  const body = elements.flyerManualBody;
  if (!toggle || !body) return;
  const expanded = toggle.getAttribute('aria-expanded') !== 'false';
  toggle.setAttribute('aria-expanded', expanded ? 'false' : 'true');
  body.hidden = expanded;
}

function updateFlyerUploadButtonLabel() {
  if (!elements.flyerManualUpload) return;
  const hasFile = Boolean(elements.flyerManualFile?.files?.[0]);
  elements.flyerManualUpload.textContent = hasFile ? 'Enviar imagen' : 'Elegir imagen';
}

function renderFlyerManualFestivalResults(query = '') {
  const results = elements.flyerManualFestivalResults;
  if (!results) return;

  const normalized = normalizeString(query);
  const matches = adminFestivalsData
    .filter((festival) => {
      if (!normalized) return true;
      const countryName = (COUNTRY_INFO[festival.country] || {}).name || festival.country;
      const searchable = [festival.name, festival.location, festival.city, festival.country, countryName]
        .filter(Boolean)
        .map(normalizeString)
        .join(' ');
      return searchable.includes(normalized);
    })
    .sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'es'))
    .slice(0, 12);

  if (!matches.length) {
    results.innerHTML = '<div class="search-empty">No se encontraron festivales</div>';
    results.style.display = 'block';
    return;
  }

  results.innerHTML = matches.map((festival) => {
    const countryInfo = COUNTRY_INFO[festival.country] || { flag: '', name: festival.country || '' };
    const place = [festival.city, countryInfo.name].filter(Boolean).join(', ');
    return `
      <div class="search-result-item" data-id="${escapeHtml(festival.id)}">
        <div class="search-result-name">${escapeHtml(festival.name || festival.id)}</div>
        <div class="search-result-info">${countryInfo.flag} ${escapeHtml(place)}</div>
      </div>
    `;
  }).join('');
  results.style.display = 'block';

  results.querySelectorAll('.search-result-item').forEach((item) => {
    item.addEventListener('click', () => selectFlyerManualFestival(item.dataset.id));
  });
}

function handleFlyerManualFestivalSearch() {
  // Al escribir se invalida la selección anterior: hay que elegir una opción
  // de la lista para que el ID sea inequívoco.
  flyerManualFestivalId = '';
  updateManualExtractButton();
  renderFlyerManualFestivalResults(elements.flyerManualFestivalSearch?.value || '');
}

function selectFlyerManualFestival(festivalId) {
  const festival = adminFestivalsData.find(f => f.id === festivalId);
  if (!festival) return;

  flyerManualFestivalId = festival.id;
  if (elements.flyerManualFestivalSearch) {
    elements.flyerManualFestivalSearch.value = festival.name || festival.id;
  }
  if (elements.flyerManualFestivalResults) {
    elements.flyerManualFestivalResults.style.display = 'none';
  }
  updateManualExtractButton();
  setFlyerManualStatus('');
}

function updateManualExtractButton() {
  const button = elements.flyerManualExtract;
  if (!button) return;
  const festival = adminFestivalsData.find(f => f.id === flyerManualFestivalId);
  const hasFlyer = Boolean(festival && festival.flyer);
  button.style.display = hasFlyer ? 'inline-block' : 'none';
}

function setFlyerManualStatus(message, type = '') {
  const status = elements.flyerManualStatus;
  if (!status) return;
  status.textContent = message || '';
  status.classList.toggle('error', type === 'error');
  status.classList.toggle('ok', type === 'ok');
}

function updateFlyerManualPreview() {
  const img = elements.flyerManualPreview;
  if (!img) return;

  updateFlyerUploadButtonLabel();
  const file = elements.flyerManualFile?.files?.[0];
  if (file) {
    if (img.dataset.objectUrl) URL.revokeObjectURL(img.dataset.objectUrl);
    const objectUrl = URL.createObjectURL(file);
    img.dataset.objectUrl = objectUrl;
    img.src = objectUrl;
    img.style.display = 'block';
    img.classList.add('has-file');
    img.title = 'Click para cambiar la imagen';
    return;
  }

  img.classList.remove('has-file');
  img.removeAttribute('title');
  if (img.dataset.objectUrl) {
    URL.revokeObjectURL(img.dataset.objectUrl);
    delete img.dataset.objectUrl;
  }

  try {
    const url = new URL(elements.flyerManualUrl?.value.trim());
    if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Protocolo no permitido');
    img.src = url.toString();
    img.style.display = 'block';
  } catch {
    img.removeAttribute('src');
    img.style.display = 'none';
  }
}

async function saveManualFlyerUrl() {
  const festivalId = flyerManualFestivalId;
  const url = elements.flyerManualUrl?.value.trim();
  if (!festivalId) return setFlyerManualStatus('Elegí un festival de la lista.', 'error');
  if (!url) return setFlyerManualStatus('Pegá una URL de imagen.', 'error');

  const button = elements.flyerManualUrlSave;
  const original = button?.textContent;
  if (button) { button.disabled = true; button.textContent = 'Guardando...'; }
  setFlyerManualStatus('Guardando...');

  try {
    const response = await fetch(`/api/admin/festivals/${encodeURIComponent(festivalId)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ flyer: url }),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Error al guardar el flyer');

    await loadAdminFestivals();
    updateManualExtractButton();
    setFlyerManualStatus('Flyer guardado. Ya podés extraer el lineup del flyer.', 'ok');
  } catch (err) {
    setFlyerManualStatus(err.message || 'Error al guardar el flyer', 'error');
  } finally {
    if (button) { button.disabled = false; button.textContent = original; }
  }
}

async function uploadManualFlyer() {
  const festivalId = flyerManualFestivalId;
  const file = elements.flyerManualFile?.files?.[0];
  if (!festivalId) return setFlyerManualStatus('Elegí un festival de la lista.', 'error');
  if (!file) return setFlyerManualStatus('Elegí una imagen de tu PC.', 'error');
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
    return setFlyerManualStatus('Formato no permitido. Usá JPG, PNG o WebP.', 'error');
  }
  if (file.size > 5 * 1024 * 1024) {
    return setFlyerManualStatus('La imagen supera los 5 MB.', 'error');
  }

  const button = elements.flyerManualUpload;
  const original = button?.textContent;
  if (button) { button.disabled = true; button.textContent = 'Subiendo...'; }
  setFlyerManualStatus('Subiendo imagen...');
  let success = false;

  try {
    const response = await fetch(`/api/admin/flyer-upload?festival=${encodeURIComponent(festivalId)}`, {
      method: 'POST',
      headers: { 'Content-Type': file.type },
      credentials: 'include',
      body: file,
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Error al subir el flyer');

    await loadAdminFestivals();
    updateManualExtractButton();
    if (elements.flyerManualUrl) elements.flyerManualUrl.value = data.flyer || '';
    if (elements.flyerManualFile) elements.flyerManualFile.value = '';
    updateFlyerManualPreview();
    setFlyerManualStatus('Flyer subido y guardado. Ya podés extraer el lineup del flyer.', 'ok');
    success = true;
  } catch (err) {
    setFlyerManualStatus(err.message || 'Error al subir el flyer', 'error');
  } finally {
    if (button) {
      button.disabled = false;
      // Si se subió, el archivo se limpió y el botón vuelve a "Subir imagen".
      if (success) updateFlyerUploadButtonLabel();
      else button.textContent = original;
    }
  }
}

async function loadAdminProposals() {
  if (!isUserAdmin || !elements.adminProposals) return;

  elements.adminProposals.innerHTML = `
    <div class="admin-loading">
      <div class="mini-loader"></div>
      <span>Cargando propuestas...</span>
    </div>
  `;

  const status = currentProposalFilter === 'all' ? '' : currentProposalFilter;
  try {
    const response = await fetch(`/api/admin/lineup-proposals?status=${encodeURIComponent(status)}`, {
      credentials: 'include'
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Error al cargar propuestas');

    adminProposalsData = Array.isArray(data.proposals) ? data.proposals : [];
    updateProposalPendingBadge(data.counts);
    renderAdminProposals(adminProposalsData, data.counts || {});
  } catch (err) {
    console.error('Error loading admin lineup proposals:', err);
    elements.adminProposals.innerHTML = `
      <div class="admin-error">${escapeHtml(err.message || 'Error al cargar propuestas')}</div>
    `;
  }
}

function renderAdminProposals(proposals, counts) {
  if (!elements.adminProposals) return;

  const countsText = [
    `${counts.pending || 0} pendientes`,
    `${counts.approved || 0} aprobadas`,
    `${counts.rejected || 0} rechazadas`,
    `${counts.superseded || 0} reemplazadas`
  ].join(' · ');

  if (!proposals.length) {
    const label = currentProposalFilter === 'all' ? 'propuestas' : `propuestas ${PROPOSAL_STATUS_LABELS[currentProposalFilter] || ''}`.trim();
    elements.adminProposals.innerHTML = `
      <div class="admin-proposals-summary">${countsText}</div>
      <div class="admin-empty">No hay ${escapeHtml(label)}.</div>
    `;
    return;
  }

  elements.adminProposals.innerHTML = `
    <div class="admin-proposals-summary">${countsText}</div>
    ${proposals.map(renderAdminProposalCard).join('')}
  `;
}

function renderProposalArtistList(names, otherNames, changeClass) {
  if (!names.length) return '<span class="proposal-empty">Sin artistas</span>';
  const other = new Set((otherNames || []).map(normalizeString));
  return names.map((name) => {
    const changed = !other.has(normalizeString(name));
    return `<span class="proposal-artist${changed ? ` ${changeClass}` : ''}">${escapeHtml(name)}</span>`;
  }).join('');
}

function renderAdminProposalCard(proposal) {
  const currentLineup = Array.isArray(proposal.currentLineup) ? proposal.currentLineup : [];
  const proposedArtists = Array.isArray(proposal.proposedArtists) ? proposal.proposedArtists : [];
  const isPending = proposal.reviewStatus === 'pending';
  const hasError = Boolean(proposal.extractionError);
  const confidence = proposal.confidence === null || proposal.confidence === undefined
    ? '—'
    : Number(proposal.confidence).toFixed(2);
  const reviewLabel = PROPOSAL_STATUS_LABELS[proposal.reviewStatus] || proposal.reviewStatus;
  const statusLabel = {
    confirmed: 'Confirmado', partial: 'Parcial', unannounced: 'Sin anunciar'
  }[proposal.lineupStatus] || (proposal.lineupStatus || '—');
  // El nombre del festival abre su ficha en otra pestaña para comparar antes/después
  // de aprobar. Ruta relativa a propósito: nunca hardcodear el dominio en public/
  // (funciona igual en localhost y en producción).
  const festivalLabel = proposal.festivalName || proposal.festivalId || '—';
  const festivalTitle = proposal.festivalId
    ? `<a class="proposal-festival-link" href="/festival/${encodeURIComponent(proposal.festivalId)}" target="_blank" rel="noopener noreferrer" title="Abrir ficha del festival en otra pestaña">${escapeHtml(festivalLabel)}</a>`
    : escapeHtml(festivalLabel);
  const proposalDates = proposal.proposalDates;
  // `datesChanged` lo calcula el backend comparando los rangos ya interpretados:
  // "13-15.05.2027" y "13-15 Mayo 2027" son la misma fecha. Si es false, no hay
  // nada que actualizar y no se ofrece el checkbox de fechas.
  const datesChanged = proposal.datesChanged;
  const sameDates = Boolean(proposalDates && proposalDates.startsOn && datesChanged === false);
  const announcement = proposal.lineupAnnouncement || {};
  const tickets = proposal.tickets || {};
  const confidenceClass = Number(proposal.confidence) < 0.6 ? ' low' : '';

  const facts = [
    `<div><strong>Fuente:</strong> ${proposal.sourceUrl
      ? `<a href="${escapeHtml(proposal.sourceUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(proposal.sourceUrl)}</a>`
      : '—'}</div>`,
    `<div><strong>Fechas actuales del catálogo:</strong> ${escapeHtml(proposal.festivalDates || '—')}</div>`,
    `<div><strong>Fechas propuestas:</strong> ${proposalDates && proposalDates.text
      ? `${escapeHtml(proposalDates.text)}${proposalDates.startsOn
        ? (sameDates ? ' <span class="proposal-same">iguales a las del catálogo</span>' : '')
        : ' <span class="proposal-warning">(no se pudo interpretar automáticamente)</span>'}`
      : '—'}</div>`,
    announcement.announcedAt
      ? `<div><strong>El sitio anuncia el lineup el:</strong> ${escapeHtml(announcement.announcedAt)}</div>`
      : '',
    tickets.status && tickets.status !== 'not_mentioned'
      ? `<div><strong>Entradas:</strong> ${escapeHtml(TICKET_STATUS_LABELS[tickets.status] || tickets.status)}${tickets.onSaleAt ? ` (${escapeHtml(tickets.onSaleAt)})` : ''}${isPending ? ' <span class="proposal-publish-note">se publica en la ficha al aprobar</span>' : ''}</div>`
      : '',
    proposal.pageEditionYear !== null && proposal.pageEditionYear !== undefined
      ? `<div><strong>Edición de la página:</strong> ${escapeHtml(String(proposal.pageEditionYear))}${proposal.editionMatchesTarget === false ? ' <span class="proposal-warning">⚠ no coincide con el catálogo</span>' : ''}</div>`
      : ''
  ].filter(Boolean).join('');

  const evidence = (proposal.evidence || []).length
    ? `<details class="proposal-details" open><summary>Evidencia textual</summary><ul>${proposal.evidence.map((quote) => `<li>${escapeHtml(quote)}</li>`).join('')}</ul></details>`
    : '';
  const uncertainty = (proposal.uncertainty || []).length
    ? `<details class="proposal-details"><summary>Dudas del extractor</summary><ul>${proposal.uncertainty.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}</ul></details>`
    : '';

  const actions = isPending && !hasError ? `
    <div class="proposal-actions">
      ${proposalDates && proposalDates.startsOn && !sameDates ? `
        <label class="proposal-date-option">
          <input type="checkbox" class="proposal-apply-dates" ${proposal.editionMatchesTarget !== false ? 'checked' : ''}>
          Actualizar también las fechas del catálogo
        </label>` : ''}
      <div class="proposal-action-buttons">
        <button type="button" class="btn-reject" data-proposal-action="reject">Rechazar</button>
        <button type="button" class="btn-approve" data-proposal-action="approve">Publicar lineup</button>
      </div>
    </div>` : '';

  return `
    <article class="admin-proposal-card" data-proposal-id="${proposal.id}">
      <div class="proposal-card-header">
        <div>
          <h4>${festivalTitle} <span class="lineup-status-badge ${escapeHtml(proposal.lineupStatus || '')}">${escapeHtml(statusLabel)}</span></h4>
          <p class="proposal-meta-line">
            Detectada ${formatProposalDate(proposal.firstSeenAt)} · ${escapeHtml(proposal.model || 'modelo desconocido')}
            · esquema v${escapeHtml(String(proposal.schemaVersion ?? '—'))}
            ${isPending ? '' : ` · ${escapeHtml(reviewLabel)} ${formatProposalDate(proposal.reviewedAt)}${proposal.reviewedBy ? ` por ${escapeHtml(proposal.reviewedBy)}` : ''}`}
          </p>
        </div>
        <div class="proposal-confidence${confidenceClass}">
          <span>Confianza</span>
          <strong>${escapeHtml(confidence)}</strong>
        </div>
      </div>

      ${hasError ? `
        <div class="proposal-error-block">
          <strong>Error de extracción:</strong> ${escapeHtml(proposal.extractionError)}
          <p>Esta propuesta no se puede publicar. Rechazala o corregí la fuente y volvé a correr el extractor.</p>
        </div>
        ${isPending ? `<div class="proposal-actions"><div class="proposal-action-buttons"><button type="button" class="btn-reject" data-proposal-action="reject">Rechazar</button></div></div>` : ''}
      ` : `
        <div class="proposal-compare">
          <div class="proposal-column">
            <h5>Catálogo actual (${currentLineup.length})</h5>
            <div class="proposal-artist-list current">${renderProposalArtistList(currentLineup, proposedArtists, 'removed')}</div>
          </div>
          <div class="proposal-column">
            <h5>Propuesta (${proposedArtists.length})</h5>
            <div class="proposal-artist-list proposed">${renderProposalArtistList(proposedArtists, currentLineup, 'added')}</div>
            ${isPending ? `
              <details class="proposal-edit">
                <summary>Editar nombres antes de publicar</summary>
                <textarea class="proposal-artists-input" rows="${Math.min(Math.max(proposedArtists.length + 2, 5), 20)}">${escapeHtml(proposedArtists.join('\n'))}</textarea>
                <small>Un nombre por línea. Se limpian sufijos como “(live)”, “DJ set” y se separan colaboraciones “b2b”.</small>
              </details>` : ''}
          </div>
        </div>
        <div class="proposal-facts">${facts}</div>
        ${evidence}
        ${uncertainty}
        ${actions}
      `}
    </article>
  `;
}

async function handleAdminProposalClick(event) {
  const button = event.target.closest('button[data-proposal-action]');
  if (!button || !elements.adminProposals?.contains(button)) return;

  const card = button.closest('[data-proposal-id]');
  if (!card) return;
  const proposalId = Number(card.dataset.proposalId);
  const action = button.dataset.proposalAction;

  if (action === 'approve') return approveLineupProposalCard(card, proposalId, button);
  if (action === 'reject') return rejectLineupProposalCard(proposalId, button);
}

async function approveLineupProposalCard(card, proposalId, button) {
  if (!confirm('¿Publicar esta grilla en el catálogo? Se actualizará el lineup público del festival.')) return;

  const textarea = card.querySelector('.proposal-artists-input');
  const artists = textarea
    ? textarea.value.split('\n').map((line) => line.trim()).filter(Boolean)
    : null;
  const applyDates = card.querySelector('.proposal-apply-dates')?.checked === true;

  button.disabled = true;
  const originalText = button.textContent;
  button.textContent = 'Publicando...';
  try {
    const response = await fetch(`/api/admin/lineup-proposals/${proposalId}/approve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ artists, applyDates })
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Error al aprobar la propuesta');

    // El catálogo cambió: invalidar el cache del admin para que la tabla de
    // festivales y el matching se recarguen con el lineup nuevo.
    adminFestivalsData = [];
    alert(`Lineup publicado: ${data.festival?.lineup?.length ?? 0} artistas.`);
    await loadAdminProposals();
  } catch (err) {
    console.error('Error approving lineup proposal:', err);
    alert(err.message || 'Error al aprobar la propuesta');
    button.disabled = false;
    button.textContent = originalText;
  }
}

async function rejectLineupProposalCard(proposalId, button) {
  if (!confirm('¿Rechazar esta propuesta? No se modificará el catálogo.')) return;

  button.disabled = true;
  const originalText = button.textContent;
  button.textContent = 'Rechazando...';
  try {
    const response = await fetch(`/api/admin/lineup-proposals/${proposalId}/reject`, {
      method: 'POST',
      credentials: 'include'
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Error al rechazar la propuesta');
    await loadAdminProposals();
  } catch (err) {
    console.error('Error rejecting lineup proposal:', err);
    alert(err.message || 'Error al rechazar la propuesta');
    button.disabled = false;
    button.textContent = originalText;
  }
}

// ==========================================
// Admin - Propuestas de datos de festival (paso 18/19)
// ==========================================

function escapeAttr(value) {
  return escapeHtml(String(value ?? '')).replace(/"/g, '&quot;');
}

async function loadAdminFacts() {
  if (!isUserAdmin || !elements.adminFacts) return;

  elements.adminFacts.innerHTML = `
    <div class="admin-loading">
      <div class="mini-loader"></div>
      <span>Cargando datos de festivales...</span>
    </div>
  `;

  const status = currentFactFilter === 'all' ? '' : currentFactFilter;
  try {
    const response = await fetch(`/api/admin/festival-fact-proposals?status=${encodeURIComponent(status)}`, {
      credentials: 'include'
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Error al cargar propuestas de datos');
    adminFactsData = Array.isArray(data.proposals) ? data.proposals : [];
    renderAdminFacts(adminFactsData, data.counts || {});
  } catch (err) {
    console.error('Error loading festival fact proposals:', err);
    elements.adminFacts.innerHTML = `
      <div class="admin-error">${escapeHtml(err.message || 'Error al cargar propuestas de datos')}</div>
    `;
  }
}

function renderAdminFacts(proposals, counts) {
  if (!elements.adminFacts) return;
  const countsText = [
    `${counts.pending || 0} pendientes`,
    `${counts.approved || 0} aprobadas`,
    `${counts.rejected || 0} rechazadas`,
    `${counts.superseded || 0} reemplazadas`
  ].join(' · ');

  if (!proposals.length) {
    elements.adminFacts.innerHTML = `
      <div class="admin-proposals-summary">${countsText}</div>
      <div class="admin-empty">No hay propuestas de datos.</div>
    `;
    return;
  }

  elements.adminFacts.innerHTML = `
    <div class="admin-proposals-summary">${countsText}</div>
    ${proposals.map(renderAdminFactCard).join('')}
  `;
}

function factStatusLabel(status) {
  return {
    confirmed: 'Confirmado', partial: 'Parcial', unannounced: 'Sin anunciar', hiatus: 'En pausa'
  }[status] || status || '—';
}

function renderAdminFactCard(proposal) {
  const isPending = proposal.reviewStatus === 'pending';
  const reviewLabel = PROPOSAL_STATUS_LABELS[proposal.reviewStatus] || proposal.reviewStatus;
  const confidence = proposal.confidence === null || proposal.confidence === undefined
    ? '—'
    : Number(proposal.confidence).toFixed(2);
  const evidence = (proposal.evidence || []).length
    ? `<details class="proposal-details" open><summary>Evidencia textual</summary><ul>${proposal.evidence.map((quote) => `<li>${escapeHtml(quote)}</li>`).join('')}</ul></details>`
    : '';
  const statusOptions = ['unannounced', 'hiatus', 'partial', 'confirmed'].map((status) => (
    `<option value="${status}" ${proposal.proposedLineupStatus === status ? 'selected' : ''}>${factStatusLabel(status)}</option>`
  )).join('');
  const proposedDates = proposal.proposedDates || proposal.currentDates || '';

  return `
    <article class="admin-proposal-card" data-fact-proposal-id="${proposal.id}">
      <div class="proposal-card-header">
        <div>
          <h4>${escapeHtml(proposal.festivalName || proposal.festivalId)}
            <span class="lineup-status-badge ${escapeHtml(proposal.proposedLineupStatus || '')}">${escapeHtml(factStatusLabel(proposal.proposedLineupStatus))}</span>
          </h4>
          <p class="proposal-meta-line">
            Detectada ${formatProposalDate(proposal.firstSeenAt)} · ${escapeHtml(proposal.model || 'modelo desconocido')}
            · esquema v${escapeHtml(String(proposal.schemaVersion ?? '—'))}
            ${isPending ? '' : ` · ${escapeHtml(reviewLabel)} ${formatProposalDate(proposal.reviewedAt)}${proposal.reviewedBy ? ` por ${escapeHtml(proposal.reviewedBy)}` : ''}`}
          </p>
        </div>
        <div class="proposal-confidence">
          <span>Confianza</span>
          <strong>${escapeHtml(confidence)}</strong>
        </div>
      </div>

      <div class="proposal-compare">
        <div class="proposal-column">
          <h5>Catálogo actual</h5>
          <div class="proposal-facts">
            <div><strong>Estado:</strong> ${escapeHtml(factStatusLabel(proposal.currentLineupStatus))}</div>
            <div><strong>Fechas:</strong> ${escapeHtml(proposal.currentDates || '—')}</div>
            <div><strong>starts_on / ends_on:</strong> ${escapeHtml(proposal.currentStartsOn || '—')} / ${escapeHtml(proposal.currentEndsOn || '—')}</div>
          </div>
        </div>
        <div class="proposal-column">
          <h5>Propuesta</h5>
          ${isPending ? `
            <label class="proposal-field-label">Estado
              <select class="form-select proposal-fact-status">${statusOptions}</select>
            </label>
            <label class="proposal-field-label">Fechas
              <input type="text" class="form-input proposal-fact-dates" value="${escapeAttr(proposedDates)}" placeholder="Ej: 23-27 Junio 2027">
            </label>
            <small>Usá un formato que entienda el parser: “23-27 Junio 2027”, “27-29 Agosto 2027”, “Septiembre 2028”.</small>
          ` : `
            <div class="proposal-facts">
              <div><strong>Estado:</strong> ${escapeHtml(factStatusLabel(proposal.proposedLineupStatus))}</div>
              <div><strong>Fechas:</strong> ${escapeHtml(proposal.proposedDates || '—')}</div>
              <div><strong>starts_on / ends_on:</strong> ${escapeHtml(proposal.proposedStartsOn || '—')} / ${escapeHtml(proposal.proposedEndsOn || '—')}</div>
            </div>
          `}
        </div>
      </div>

      <div class="proposal-facts">
        <div><strong>Fuente:</strong> ${proposal.pageUrl || proposal.sourceUrl
          ? `<a href="${escapeAttr(proposal.pageUrl || proposal.sourceUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(proposal.pageUrl || proposal.sourceUrl)} ↗</a>`
          : '—'}</div>
        ${proposal.payload?.editionStatus ? `<div><strong>Edición detectada:</strong> ${escapeHtml(proposal.payload.editionStatus)}${proposal.payload.editionYear ? ` · ${escapeHtml(String(proposal.payload.editionYear))}` : ''}</div>` : ''}
      </div>
      ${evidence}

      ${isPending ? `
        <div class="proposal-actions">
          <div class="proposal-action-buttons">
            <button type="button" class="btn-reject" data-fact-action="reject">Rechazar</button>
            <button type="button" class="btn-approve" data-fact-action="approve">Aplicar cambios</button>
          </div>
        </div>` : ''}
    </article>
  `;
}

async function handleAdminFactClick(event) {
  const button = event.target.closest('button[data-fact-action]');
  if (!button || !elements.adminFacts?.contains(button)) return;
  const card = button.closest('[data-fact-proposal-id]');
  if (!card) return;
  const proposalId = Number(card.dataset.factProposalId);
  const action = button.dataset.factAction;
  if (action === 'approve') return approveAdminFactProposal(card, proposalId, button);
  if (action === 'reject') return rejectAdminFactProposal(proposalId, button);
}

async function approveAdminFactProposal(card, proposalId, button) {
  if (!confirm('¿Aplicar estos datos al festival? Se actualizarán fechas y estado en el catálogo público.')) return;

  const dates = card.querySelector('.proposal-fact-dates')?.value.trim() || null;
  const lineupStatus = card.querySelector('.proposal-fact-status')?.value || null;
  button.disabled = true;
  const originalText = button.textContent;
  button.textContent = 'Aplicando...';
  try {
    const response = await fetch(`/api/admin/festival-fact-proposals/${proposalId}/approve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ dates, lineupStatus })
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Error al aplicar los datos');

    adminFestivalsData = [];
    alert(`Datos aplicados a ${data.festival?.name || 'festival'}.`);
    await loadAdminFacts();
  } catch (err) {
    console.error('Error approving festival fact proposal:', err);
    alert(err.message || 'Error al aplicar los datos');
    button.disabled = false;
    button.textContent = originalText;
  }
}

async function rejectAdminFactProposal(proposalId, button) {
  if (!confirm('¿Rechazar esta propuesta de datos? No se modificará el catálogo.')) return;
  button.disabled = true;
  const originalText = button.textContent;
  button.textContent = 'Rechazando...';
  try {
    const response = await fetch(`/api/admin/festival-fact-proposals/${proposalId}/reject`, {
      method: 'POST',
      credentials: 'include'
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Error al rechazar la propuesta');
    await loadAdminFacts();
  } catch (err) {
    console.error('Error rejecting festival fact proposal:', err);
    alert(err.message || 'Error al rechazar la propuesta');
    button.disabled = false;
    button.textContent = originalText;
  }
}

// ==========================================
// Admin - Gestion de Festivales
// ==========================================

function switchAdminTab(tab) {
  currentAdminTab = tab;

  // Actualizar botones de tabs
  elements.adminTabBtns.forEach(btn => {
    btn.classList.toggle('active', btn.dataset.adminTab === tab);
  });

  // Mostrar/ocultar secciones
  if (elements.adminSuggestionsSection) {
    elements.adminSuggestionsSection.style.display = tab === 'suggestions' ? 'block' : 'none';
  }
  if (elements.adminProposalsSection) {
    elements.adminProposalsSection.style.display = tab === 'proposals' ? 'block' : 'none';
  }
  if (elements.adminFactsSection) {
    elements.adminFactsSection.style.display = tab === 'facts' ? 'block' : 'none';
  }
  if (elements.adminFestivalsSection) {
    elements.adminFestivalsSection.style.display = tab === 'festivals' ? 'block' : 'none';
  }
  if (elements.adminFlyersSection) {
    elements.adminFlyersSection.style.display = tab === 'flyers' ? 'block' : 'none';
  }
  if (elements.adminMetricsSection) {
    elements.adminMetricsSection.style.display = tab === 'metrics' ? 'block' : 'none';
  }
  if (elements.adminAiSection) {
    elements.adminAiSection.style.display = tab === 'ai' ? 'block' : 'none';
  }
  if (elements.adminUsersSection) {
    elements.adminUsersSection.style.display = tab === 'users' ? 'block' : 'none';
  }

  // Cargar datos si es necesario
  if (tab === 'festivals' && adminFestivalsData.length === 0) {
    loadAdminFestivals();
  }
  if (tab === 'flyers') {
    loadAdminFlyerCandidates();
    // El select de "Cargar flyer a mano" necesita todos los festivales. Si el
    // admin entra directo al tab sin pasar por Festivales, se cargan acá.
    if (adminFestivalsData.length === 0) {
      loadAdminFestivals().then(updateManualExtractButton);
    } else {
      updateManualExtractButton();
    }
  }
  if (tab === 'proposals') {
    loadAdminProposals();
  }
  if (tab === 'facts') {
    loadAdminFacts();
  }
  if (tab === 'metrics') {
    loadAdminMetrics();
  }
  if (tab === 'ai') {
    loadAdminAi();
  }
  if (tab === 'users') {
    switchUsersTab(currentUsersTab);
    if (adminUsersData.length === 0) loadAdminUsers();
  }
}

async function loadAdminFestivals() {
  if (!isUserAdmin) return;

  if (elements.adminFestivalsTbody) {
    elements.adminFestivalsTbody.innerHTML = `
      <tr>
        <td colspan="5" class="admin-loading-cell">
          <div class="mini-loader"></div>
          <span>Cargando festivales...</span>
        </td>
      </tr>
    `;
  }

  try {
    const response = await fetch('/api/admin/festivals', { credentials: 'include' });
    const data = await response.json();

    if (response.ok) {
      adminFestivalsData = data.festivals;
      renderAdminFestivalsTable();
    } else {
      throw new Error(data.error || 'Error al cargar festivales');
    }
  } catch (err) {
    console.error('Error loading admin festivals:', err);
    if (elements.adminFestivalsTbody) {
      elements.adminFestivalsTbody.innerHTML = `
        <tr>
          <td colspan="5" class="admin-error-cell">Error al cargar festivales</td>
        </tr>
      `;
    }
  }
}

function renderAdminFestivalsTable() {
  if (!elements.adminFestivalsTbody) return;

  const query = normalizeString(currentAdminFestivalSearch);
  const filtered = query
    ? adminFestivalsData.filter(f => {
      const countryInfo = COUNTRY_INFO[f.country] || { name: f.country || '' };
      const searchable = [f.name, f.location, f.city, f.country, countryInfo.name]
        .filter(Boolean)
        .map(normalizeString)
        .join(' ');
      return searchable.includes(query);
    })
    : adminFestivalsData;

  // Actualizar contador
  if (elements.adminFestivalsCount) {
    elements.adminFestivalsCount.textContent = query
      ? `${filtered.length} de ${adminFestivalsData.length} festivales`
      : `${adminFestivalsData.length} festivales`;
  }

  if (!filtered.length) {
    const message = adminFestivalsData.length === 0 ? 'No hay festivales' : 'No se encontraron festivales';
    elements.adminFestivalsTbody.innerHTML = `
      <tr>
        <td colspan="5" class="admin-empty-cell">${message}</td>
      </tr>
    `;
    return;
  }

  const statusLabels = {
    'confirmed': 'Confirmado',
    'partial': 'Parcial',
    'unannounced': 'Sin anunciar',
    'hiatus': 'En pausa'
  };

  const html = filtered.map(f => {
    const countryInfo = COUNTRY_INFO[f.country] || { name: f.country, flag: '' };
    const statusLabel = statusLabels[f.lineupStatus] || f.lineupStatus;

    return `
      <tr data-id="${f.id}">
        <td class="festival-name-cell">
          <a class="admin-festival-link" href="/festival/${encodeURIComponent(f.id)}"
             target="_blank" rel="noopener noreferrer" title="Abrir ficha pública en otra pestaña">
            <strong>${escapeHtml(f.name)}</strong>
          </a>
          ${f.website ? `<a href="${escapeHtml(f.website)}" target="_blank" rel="noopener noreferrer" class="festival-link-icon" title="Sitio web">🔗</a>` : ''}
        </td>
        <td>${countryInfo.flag} ${escapeHtml(f.city)}, ${countryInfo.name}</td>
        <td>${escapeHtml(f.dates || 'TBA')}</td>
        <td><span class="lineup-status-badge ${f.lineupStatus}">${statusLabel}</span></td>
        <td class="actions-cell">
          <button class="btn-edit-festival" onclick="openEditFestivalModal('${f.id}')">Editar</button>
          <button class="btn-delete-festival" onclick="deleteFestival('${f.id}')">Eliminar</button>
        </td>
      </tr>
    `;
  }).join('');

  elements.adminFestivalsTbody.innerHTML = html;
}

function openEditFestivalModal(festivalId) {
  const festival = adminFestivalsData.find(f => f.id === festivalId);
  if (!festival) {
    alert('Festival no encontrado');
    return;
  }

  // Rellenar el formulario
  elements.editFestivalId.value = festival.id;
  elements.editFestivalName.value = festival.name || '';
  elements.editFestivalCountry.value = festival.country || '';
  elements.editFestivalCity.value = festival.city || '';
  elements.editFestivalDates.value = festival.dates || '';
  elements.editFestivalWebsite.value = festival.website || '';
  elements.editFestivalLineupSource.value = festival.lineupSourceUrl || '';
  updateLineupSourcePreview();
  elements.editFestivalStatus.value = festival.lineupStatus || 'unannounced';
  elements.editFestivalInstagram.value = festival.instagram || '';
  elements.editFestivalFlyer.value = festival.flyer || '';
  updateFlyerPreview();
  const hasFlyerWidth = festival.flyerWidth !== null && festival.flyerWidth !== undefined;
  elements.editFestivalFlyerWidth.value = hasFlyerWidth ? festival.flyerWidth : 100;
  elements.editFestivalFlyerWidthDefault.checked = !hasFlyerWidth;
  updateFlyerWidthUI();
  if (elements.editFestivalExtractFlyer) {
    elements.editFestivalExtractFlyer.style.display = festival.flyer ? 'inline-block' : 'none';
  }
  elements.editFestivalTickets.value = festival.tickets?.status || '';

  // Mostrar modal
  elements.editFestivalModal.style.display = 'flex';
}

function closeEditFestivalModal() {
  elements.editFestivalModal.style.display = 'none';
  elements.editFestivalForm.reset();
}

function updateLineupSourcePreview() {
  const link = elements.editFestivalLineupSourceLink;
  const value = elements.editFestivalLineupSource?.value.trim();
  if (!link) return;

  try {
    const url = new URL(value);
    if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Protocolo no permitido');
    link.href = url.toString();
    link.classList.add('is-link');
  } catch {
    link.removeAttribute('href');
    link.classList.remove('is-link');
  }
}

function updateFlyerPreview() {
  const img = elements.editFestivalFlyerPreview;
  const value = elements.editFestivalFlyer?.value.trim();
  if (!img) return;

  try {
    const url = new URL(value);
    if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Protocolo no permitido');
    img.src = url.toString();
    img.style.display = 'block';
  } catch {
    img.removeAttribute('src');
    img.style.display = 'none';
  }
}

function updateFlyerWidthUI() {
  const slider = elements.editFestivalFlyerWidth;
  const checkbox = elements.editFestivalFlyerWidthDefault;
  const label = elements.editFestivalFlyerWidthValue;
  if (!slider || !checkbox || !label) return;
  label.textContent = checkbox.checked ? 'por defecto' : `${slider.value}%`;
}

async function saveEditFestival(e) {
  e.preventDefault();

  const festivalId = elements.editFestivalId.value;
  const countryCode = elements.editFestivalCountry.value;
  const city = elements.editFestivalCity.value;

  // Construir location
  const countryInfo = COUNTRY_INFO[countryCode] || { name: countryCode };
  const location = `${city}, ${countryInfo.name}`;

  const updates = {
    name: elements.editFestivalName.value,
    country: countryCode,
    city: city,
    location: location,
    dates: elements.editFestivalDates.value,
    website: elements.editFestivalWebsite.value,
    lineupSourceUrl: elements.editFestivalLineupSource.value.trim() || null,
    lineupStatus: elements.editFestivalStatus.value,
    instagram: elements.editFestivalInstagram.value.trim() || null,
    flyer: elements.editFestivalFlyer.value.trim() || null,
    flyerWidth: elements.editFestivalFlyerWidthDefault.checked
      ? null
      : Number(elements.editFestivalFlyerWidth.value),
    // '' = "sin datos" en el select: se manda null para borrar el estado.
    ticketsStatus: elements.editFestivalTickets.value || null
  };

  try {
    const response = await fetch(`/api/admin/festivals/${festivalId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify(updates)
    });

    const data = await response.json();

    if (response.ok) {
      closeEditFestivalModal();
      // Actualizar cache local
      const index = adminFestivalsData.findIndex(f => f.id === festivalId);
      if (index !== -1) {
        adminFestivalsData[index] = { ...adminFestivalsData[index], ...updates };
      }
      renderAdminFestivalsTable();
      alert('Festival actualizado correctamente');
    } else {
      alert(data.error || 'Error al actualizar el festival');
    }
  } catch (err) {
    console.error('Error saving festival:', err);
    alert('Error al guardar los cambios');
  }
}

async function deleteFestival(festivalId) {
  const festival = adminFestivalsData.find(f => f.id === festivalId);
  if (!festival) return;

  if (!confirm(`¿Eliminar el festival "${festival.name}"? Esta accion no se puede deshacer.`)) {
    return;
  }

  try {
    const response = await fetch(`/api/admin/festivals/${festivalId}`, {
      method: 'DELETE',
      credentials: 'include'
    });

    const data = await response.json();

    if (response.ok) {
      // Eliminar del cache local
      adminFestivalsData = adminFestivalsData.filter(f => f.id !== festivalId);
      renderAdminFestivalsTable();
      alert('Festival eliminado correctamente');
    } else {
      alert(data.error || 'Error al eliminar el festival');
    }
  } catch (err) {
    console.error('Error deleting festival:', err);
    alert('Error al eliminar el festival');
  }
}

// Extrae el lineup desde el flyer confirmado (visión). Crea una propuesta
// `pending`; no publica nada. El admin la revisa en "Propuestas de lineup".
async function extractLineupFromFlyer(festivalId, sourceButton = null) {
  const festival = adminFestivalsData.find(f => f.id === festivalId);
  if (!festival) return;
  if (!festival.flyer) {
    alert('Este festival no tiene un flyer confirmado.');
    return;
  }

  if (!confirm(`¿Extraer el lineup de "${festival.name}" desde su flyer?\n\nSe crea una propuesta para revisar. No se publica nada hasta que la apruebes.`)) {
    return;
  }

  const button = sourceButton
    || (flyerManualFestivalId === festivalId ? elements.flyerManualExtract : null);
  const originalText = button ? button.textContent : '';
  if (button) {
    button.disabled = true;
    button.textContent = 'Extrayendo...';
  }

  try {
    const response = await fetch(`/api/admin/festivals/${festivalId}/extract-flyer-lineup`, {
      method: 'POST',
      credentials: 'include'
    });
    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.error || 'Error al extraer el lineup del flyer');
    }

    if (data.unchanged) {
      if (button) {
        button.disabled = false;
        button.textContent = originalText;
      }
      alert('El flyer no cambia nada respecto del catálogo: mismo lineup, fechas y entradas. No se creó una propuesta.');
      return;
    }

    loadProposalPendingCount();
    if (button) {
      button.disabled = false;
      button.textContent = originalText;
    }
    const summary = `Propuesta creada: ${data.artistsCount} artistas (${data.lineupStatus}, confianza ${data.confidence ?? '—'}).`;
    if (confirm(`${summary}\n\n¿Ir a "Propuestas de lineup" para revisarla?`)) {
      closeEditFestivalModal();
      switchAdminTab('proposals');
    }
  } catch (err) {
    alert(err.message || 'Error al extraer el lineup del flyer');
    if (button) {
      button.disabled = false;
      button.textContent = originalText;
    }
  }
}

// ==========================================
// Admin - Rollover de Festivales Vencidos
// ==========================================

function openLineupRolloverModal() {
  if (!elements.lineupRolloverModal) return;

  elements.lineupRolloverModal.style.display = 'flex';
  document.body.style.overflow = 'hidden';

  if (elements.lineupRolloverConfirm) {
    elements.lineupRolloverConfirm.style.display = 'none';
    elements.lineupRolloverConfirm.disabled = false;
    elements.lineupRolloverConfirm.textContent = 'Confirmar y rotar';
  }
  if (elements.lineupRolloverCancel) {
    elements.lineupRolloverCancel.disabled = false;
    elements.lineupRolloverCancel.textContent = 'Cancelar';
  }

  if (elements.lineupRolloverPreview) {
    elements.lineupRolloverPreview.innerHTML = `
      <div style="display: flex; align-items: center; justify-content: center; gap: 10px; padding: 30px 0; color: var(--text-muted);">
        <div class="mini-loader"></div>
        <span>Calculando festivales vencidos y preparando vista previa...</span>
      </div>
    `;
  }

  loadLineupRolloverPreview();
}

function closeLineupRolloverModal() {
  if (!elements.lineupRolloverModal) return;
  elements.lineupRolloverModal.style.display = 'none';
  document.body.style.overflow = '';
}

function renderMarkdownReport(md) {
  if (!md) return '';
  const lines = md.split('\n');
  const out = [];
  let inList = false;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      if (inList) {
        out.push('</ul>');
        inList = false;
      }
      continue;
    }

    if (trimmed.startsWith('# ')) {
      if (inList) { out.push('</ul>'); inList = false; }
      out.push(`<h4>${formatMarkdownInline(trimmed.slice(2))}</h4>`);
    } else if (trimmed.startsWith('## ')) {
      if (inList) { out.push('</ul>'); inList = false; }
      out.push(`<h5>${formatMarkdownInline(trimmed.slice(3))}</h5>`);
    } else if (line.startsWith('  - ') || line.startsWith('   - ') || line.startsWith('    - ')) {
      if (!inList) {
        out.push('<ul class="rollover-report-list">');
        inList = true;
      }
      out.push(`<li class="rollover-report-nested">${formatMarkdownInline(trimmed.slice(2))}</li>`);
    } else if (trimmed.startsWith('- ')) {
      if (!inList) {
        out.push('<ul class="rollover-report-list">');
        inList = true;
      }
      out.push(`<li>${formatMarkdownInline(trimmed.slice(2))}</li>`);
    } else {
      if (inList) {
        out.push(`<li class="rollover-report-subtext">${formatMarkdownInline(trimmed)}</li>`);
      } else {
        out.push(`<p>${formatMarkdownInline(trimmed)}</p>`);
      }
    }
  }
  if (inList) out.push('</ul>');
  return out.join('\n');
}

function formatMarkdownInline(str) {
  return escapeHtml(str)
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/`([^`]+)`/g, '<code>$1</code>');
}

async function loadLineupRolloverPreview() {
  try {
    const response = await fetch('/api/admin/lineup-rollover?dry=1', {
      method: 'POST',
      credentials: 'include'
    });
    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.error || 'Error al obtener vista previa');
    }

    if (elements.lineupRolloverPreview) {
      elements.lineupRolloverPreview.innerHTML = renderMarkdownReport(data.report || data.markdown || '');
    }

    const cantCandidatos = data.counts?.candidatos ?? (data.items?.length || 0);
    if (elements.lineupRolloverConfirm) {
      if (cantCandidatos > 0) {
        elements.lineupRolloverConfirm.style.display = 'inline-flex';
        elements.lineupRolloverConfirm.textContent = `Confirmar y rotar (${cantCandidatos})`;
      } else {
        elements.lineupRolloverConfirm.style.display = 'none';
        if (elements.lineupRolloverCancel) {
          elements.lineupRolloverCancel.textContent = 'Cerrar';
        }
      }
    }
  } catch (err) {
    console.error('Error cargando preview de rollover:', err);
    if (elements.lineupRolloverPreview) {
      elements.lineupRolloverPreview.innerHTML = `
        <div class="admin-error-cell" style="padding: 20px; text-align: center;">
          ${escapeHtml(err.message || 'Error al cargar vista previa')}
        </div>
      `;
    }
  }
}

async function confirmLineupRollover() {
  if (!elements.lineupRolloverConfirm) return;

  elements.lineupRolloverConfirm.disabled = true;
  elements.lineupRolloverConfirm.textContent = 'Rotando...';
  if (elements.lineupRolloverCancel) {
    elements.lineupRolloverCancel.disabled = true;
  }

  try {
    const response = await fetch('/api/admin/lineup-rollover', {
      method: 'POST',
      credentials: 'include'
    });
    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.error || 'Error al rotar festivales');
    }

    const cantRotados = data.counts?.rotados ?? (data.items?.length || 0);
    if (elements.lineupRolloverPreview) {
      elements.lineupRolloverPreview.innerHTML = `
        <div class="rollover-banner-success">
          ✓ Se rotaron exitosamente ${cantRotados} ${cantRotados === 1 ? 'festival' : 'festivales'}.
        </div>
        ${renderMarkdownReport(data.report || data.markdown || '')}
      `;
    }

    elements.lineupRolloverConfirm.style.display = 'none';
    if (elements.lineupRolloverCancel) {
      elements.lineupRolloverCancel.disabled = false;
      elements.lineupRolloverCancel.textContent = 'Cerrar';
    }

    // Recargar tabla de festivales del admin para reflejar los cambios
    await loadAdminFestivals();
  } catch (err) {
    console.error('Error aplicando rollover:', err);
    alert(err.message || 'Error al rotar festivales');
    elements.lineupRolloverConfirm.disabled = false;
    elements.lineupRolloverConfirm.textContent = 'Confirmar y rotar';
    if (elements.lineupRolloverCancel) {
      elements.lineupRolloverCancel.disabled = false;
    }
  }
}

// ==========================================
// Admin - Gestion de Usuarios
// ==========================================

async function loadAdminUsers() {
  if (!isUserAdmin) return;

  if (elements.adminUsersTbody) {
    elements.adminUsersTbody.innerHTML = `
      <tr>
        <td colspan="6" class="admin-loading-cell">
          <div class="mini-loader"></div>
          <span>Cargando usuarios...</span>
        </td>
      </tr>
    `;
  }

  try {
    const response = await fetch('/api/admin/users', {
      credentials: 'include'
    });

    if (!response.ok) {
      throw new Error('Error al cargar usuarios');
    }

    const data = await response.json();
    adminUsersData = data.users;
    renderAdminUsersTable();
    // Mantiene el número del tab alineado con la lista recién cargada.
    updateAdminTabCounts({ users: adminUsersData.length });
  } catch (err) {
    console.error('Error loading admin users:', err);
    if (elements.adminUsersTbody) {
      elements.adminUsersTbody.innerHTML = `
        <tr>
          <td colspan="6" class="admin-error-cell">Error al cargar usuarios</td>
        </tr>
      `;
    }
  }
}

function renderAdminUsersTable() {
  if (elements.adminUsersCount) {
    elements.adminUsersCount.textContent = `${adminUsersData.length} usuarios`;
  }

  if (!elements.adminUsersTbody) return;

  if (adminUsersData.length === 0) {
    elements.adminUsersTbody.innerHTML = `
      <tr>
        <td colspan="6" class="admin-empty-cell">No hay usuarios registrados</td>
      </tr>
    `;
    return;
  }

  const html = adminUsersData.map(u => {
    // Determinar badge de rol
    let roleClass = 'user';
    let roleLabel = 'Usuario';
    if (u.role?.includes('dev')) {
      roleClass = 'dev';
      roleLabel = 'Admin + Dev';
    } else if (u.role?.includes('admin')) {
      roleClass = 'admin';
      roleLabel = 'Admin';
    }

    // Formatear fecha
    const createdDate = u.created_at ? new Date(u.created_at).toLocaleDateString('es-ES', {
      day: '2-digit',
      month: 'short',
      year: 'numeric'
    }) : '-';

    return `
      <tr data-id="${u.id}">
        <td class="user-email-cell">${u.email}</td>
        <td>${u.name || '-'}</td>
        <td><span class="role-badge ${roleClass}">${roleLabel}</span></td>
        <td>${u.lastfm_username || '-'}</td>
        <td>${createdDate}</td>
        <td class="actions-cell">
          <button class="btn-edit-user" onclick="openEditUserModal(${u.id})">Editar</button>
          <button class="btn-delete-user" onclick="openDeleteUserModal(${u.id})">Eliminar</button>
        </td>
      </tr>
    `;
  }).join('');

  elements.adminUsersTbody.innerHTML = html;
}

// ---------------------------------------------------------------------------
// Admin - Newsletter (sub-tab de Usuarios)
// ---------------------------------------------------------------------------

function switchUsersTab(tab) {
  currentUsersTab = tab === 'newsletter' ? 'newsletter' : 'users';
  elements.adminUsersSubtabs?.forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.usersTab === currentUsersTab);
  });
  if (elements.adminUsersListSection) {
    elements.adminUsersListSection.style.display = currentUsersTab === 'users' ? 'block' : 'none';
  }
  if (elements.adminNewsletterSection) {
    elements.adminNewsletterSection.style.display = currentUsersTab === 'newsletter' ? 'block' : 'none';
  }
  if (currentUsersTab === 'newsletter') loadAdminNewsletter();
}

function setNewsletterStatus(message, type = '') {
  const status = elements.adminNewsletterStatus;
  if (!status) return;
  status.textContent = message || '';
  status.classList.toggle('ok', type === 'ok');
  status.classList.toggle('error', type === 'error');
}

function updateNewsletterCount(users = []) {
  if (!elements.adminNewsletterCount) return;
  const subscribed = users.filter((user) => user.optIn).length;
  elements.adminNewsletterCount.textContent = users.length
    ? `${subscribed} de ${users.length} suscriptos`
    : '';
}

async function loadAdminNewsletter() {
  if (!isUserAdmin || !elements.adminNewsletterTbody) return;
  elements.adminNewsletterTbody.innerHTML = `
    <tr>
      <td colspan="4" class="admin-loading-cell">
        <div class="mini-loader"></div>
        <span>Cargando usuarios...</span>
      </td>
    </tr>
  `;
  try {
    const response = await fetch('/api/admin/newsletter/users', { credentials: 'include' });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Error al cargar usuarios');
    renderAdminNewsletterUsers(data.users || []);
  } catch (err) {
    console.error('Error loading newsletter users:', err);
    elements.adminNewsletterTbody.innerHTML = `
      <tr><td colspan="4" class="admin-error-cell">${escapeHtml(err.message || 'Error al cargar usuarios')}</td></tr>
    `;
  }
}

function renderAdminNewsletterUsers(users) {
  if (!elements.adminNewsletterTbody) return;
  updateNewsletterCount(users);

  if (!users.length) {
    elements.adminNewsletterTbody.innerHTML = `
      <tr><td colspan="4" class="admin-empty-cell">No hay usuarios registrados</td></tr>
    `;
    return;
  }

  elements.adminNewsletterTbody.innerHTML = users.map((user) => `
    <tr data-id="${user.id}">
      <td class="user-email-cell">${escapeHtml(user.email)}</td>
      <td>${escapeHtml(user.name || '-')}</td>
      <td>
        <input type="checkbox" class="admin-newsletter-toggle" ${user.optIn ? 'checked' : ''}
          aria-label="Recibir newsletter">
      </td>
      <td>${user.lastSentAt ? formatProposalDate(user.lastSentAt) : '—'}</td>
    </tr>
  `).join('');
}

async function handleNewsletterToggle(event) {
  const checkbox = event.target.closest('.admin-newsletter-toggle');
  if (!checkbox) return;
  const row = checkbox.closest('tr');
  const userId = Number(row?.dataset.id);
  if (!Number.isInteger(userId) || userId <= 0) return;

  const optIn = checkbox.checked;
  checkbox.disabled = true;
  setNewsletterStatus(optIn ? 'Activando...' : 'Desactivando...');

  try {
    const response = await fetch(`/api/admin/newsletter/users/${userId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ optIn }),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Error al guardar');
    setNewsletterStatus(optIn ? 'Suscripto.' : 'Desuscripto.', 'ok');
    await loadAdminNewsletter();
  } catch (err) {
    checkbox.checked = !optIn;
    setNewsletterStatus(err.message || 'Error al guardar', 'error');
  } finally {
    checkbox.disabled = false;
  }
}

async function sendNewsletterTest() {
  const button = elements.adminNewsletterTest;
  if (button) {
    button.disabled = true;
    button.textContent = 'Enviando...';
  }
  setNewsletterStatus('Enviando prueba...');

  try {
    const response = await fetch('/api/admin/newsletter/test', {
      method: 'POST',
      credentials: 'include',
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Error al enviar la prueba');
    setNewsletterStatus(`Prueba enviada a ${data.to} (${data.items} novedades).`, 'ok');
  } catch (err) {
    setNewsletterStatus(err.message || 'Error al enviar la prueba', 'error');
  } finally {
    if (button) {
      button.disabled = false;
      button.textContent = 'Enviar prueba a mi email';
    }
  }
}

function openEditUserModal(userId) {
  const user = adminUsersData.find(u => u.id === userId);
  if (!user) return;

  elements.editUserId.value = user.id;
  elements.editUserEmail.value = user.email || '';
  elements.editUserName.value = user.name || '';
  elements.editUserRole.value = user.role || 'user';
  elements.editUserLastfm.value = user.lastfm_username || '';
  elements.editUserPassword.value = '';

  elements.editUserModal.style.display = 'flex';
  document.body.style.overflow = 'hidden';
}

function closeEditUserModal() {
  elements.editUserModal.style.display = 'none';
  document.body.style.overflow = '';
}

async function saveEditUser(e) {
  e.preventDefault();

  const userId = elements.editUserId.value;
  const updates = {
    name: elements.editUserName.value.trim(),
    email: elements.editUserEmail.value.trim(),
    role: elements.editUserRole.value,
    lastfm_username: elements.editUserLastfm.value.trim() || null
  };

  // Solo incluir password si se ingreso una nueva
  const newPassword = elements.editUserPassword.value;
  if (newPassword) {
    updates.new_password = newPassword;
  }

  try {
    const response = await fetch(`/api/admin/users/${userId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify(updates)
    });

    const data = await response.json();

    if (response.ok) {
      // Actualizar en cache local
      const index = adminUsersData.findIndex(u => u.id === parseInt(userId));
      if (index !== -1) {
        adminUsersData[index] = { ...adminUsersData[index], ...data.user };
      }
      renderAdminUsersTable();
      closeEditUserModal();
      alert('Usuario actualizado correctamente');
    } else {
      alert(data.error || 'Error al actualizar el usuario');
    }
  } catch (err) {
    console.error('Error updating user:', err);
    alert('Error al actualizar el usuario');
  }
}

function openDeleteUserModal(userId) {
  const user = adminUsersData.find(u => u.id === userId);
  if (!user) return;

  userToDelete = userId;
  elements.deleteUserEmail.textContent = user.email;
  elements.deleteUserModal.style.display = 'flex';
  document.body.style.overflow = 'hidden';
}

function closeDeleteUserModal() {
  elements.deleteUserModal.style.display = 'none';
  document.body.style.overflow = '';
  userToDelete = null;
}

async function confirmDeleteUser() {
  if (!userToDelete) return;

  try {
    const response = await fetch(`/api/admin/users/${userToDelete}`, {
      method: 'DELETE',
      credentials: 'include'
    });

    const data = await response.json();

    if (response.ok) {
      adminUsersData = adminUsersData.filter(u => u.id !== userToDelete);
      renderAdminUsersTable();
      loadAdminTabCounts();
      closeDeleteUserModal();
      alert('Usuario eliminado correctamente');
    } else {
      alert(data.error || 'Error al eliminar el usuario');
    }
  } catch (err) {
    console.error('Error deleting user:', err);
    alert('Error al eliminar el usuario');
  }
}

// Modal: Eliminar cuenta propia (Preferencias)
function openDeleteMyAccountModal() {
  if (elements.deleteMyAccountError) {
    elements.deleteMyAccountError.textContent = '';
    elements.deleteMyAccountError.style.display = 'none';
  }
  if (elements.deleteMyAccountConfirm) {
    elements.deleteMyAccountConfirm.disabled = false;
    elements.deleteMyAccountConfirm.textContent = window.t
      ? t('preferences.deleteAccountModal.confirm')
      : 'Eliminar definitivamente';
  }
  elements.deleteMyAccountModal.style.display = 'flex';
  document.body.style.overflow = 'hidden';
}

function closeDeleteMyAccountModal() {
  elements.deleteMyAccountModal.style.display = 'none';
  document.body.style.overflow = '';
}

async function confirmDeleteMyAccount() {
  if (elements.deleteMyAccountConfirm) {
    elements.deleteMyAccountConfirm.disabled = true;
    elements.deleteMyAccountConfirm.textContent = window.t
      ? t('preferences.deleteAccountModal.deleting')
      : 'Eliminando...';
  }

  try {
    const response = await fetch('/api/user/account', {
      method: 'DELETE',
      credentials: 'include'
    });

    const data = await response.json().catch(() => ({}));

    if (response.ok) {
      closeDeleteMyAccountModal();
      currentUser = null;
      isDemo = false;
      myArtists = [];
      myGenres = [];
      myFavoriteFestivals = [];
      navigateTo('/', { replace: true });
    } else {
      if (elements.deleteMyAccountConfirm) {
        elements.deleteMyAccountConfirm.disabled = false;
        elements.deleteMyAccountConfirm.textContent = window.t
          ? t('preferences.deleteAccountModal.confirm')
          : 'Eliminar definitivamente';
      }
      if (elements.deleteMyAccountError) {
        elements.deleteMyAccountError.textContent = data.error || 'Error al eliminar la cuenta';
        elements.deleteMyAccountError.style.display = 'block';
      }
    }
  } catch (err) {
    console.error('Error deleting own account:', err);
    if (elements.deleteMyAccountConfirm) {
      elements.deleteMyAccountConfirm.disabled = false;
      elements.deleteMyAccountConfirm.textContent = window.t
        ? t('preferences.deleteAccountModal.confirm')
        : 'Eliminar definitivamente';
    }
    if (elements.deleteMyAccountError) {
      elements.deleteMyAccountError.textContent = 'Error de conexión al eliminar la cuenta';
      elements.deleteMyAccountError.style.display = 'block';
    }
  }
}

// ==========================================
// Navegacion
// ==========================================

function showSection(section) {
  // Ya hay una sección decidida: liberamos el bloqueo anti-flash que puso
  // index.html en los deep links (ver `route-boot` en styles.css).
  document.documentElement.classList.remove('route-boot');
  elements.landing.style.display = section === 'landing' ? 'grid' : 'none';
  elements.loading.style.display = section === 'loading' ? 'flex' : 'none';
  elements.preferences.style.display = section === 'preferences' ? 'block' : 'none';
  elements.results.style.display = section === 'results' ? 'block' : 'none';
  elements.festivalDetail.style.display = section === 'festival-detail' ? 'block' : 'none';
  elements.error.style.display = section === 'error' ? 'flex' : 'none';

  // Mostrar/ocultar menu de usuario
  const showUserUI = (currentUser || isDemo) && (section === 'preferences' || section === 'results' || section === 'festival-detail');
  elements.userMenu.style.display = showUserUI ? 'flex' : 'none';
  const editPreferences = document.getElementById('dropdown-edit-preferences');
  if (editPreferences) editPreferences.style.display = isDemo ? 'none' : '';

  // Ocultar selector de idioma suelto cuando el user-menu está visible (idioma está en el dropdown)
  const langSelector = document.getElementById('language-selector');
  if (langSelector) {
    langSelector.style.display = showUserUI ? 'none' : '';
  }

  // Cerrar dropdown al cambiar de seccion
  elements.userDropdown?.classList.remove('open');
}

// ==========================================
// Client-Side Router
// ==========================================

let currentRoute = null;

/**
 * Navegar a una ruta, actualizando la URL y mostrando la seccion correspondiente.
 * @param {string} path - Ruta URL (ej: '/festivals', '/festival/primavera-sound')
 * @param {object} options
 * @param {boolean} options.replace - Usar replaceState en vez de pushState
 * @param {boolean} options.skipPush - No tocar la URL (usado por popstate)
 */
function navigateTo(path, options = {}) {
  const { replace = false, skipPush = false } = options;

  if (!path.startsWith('/')) path = '/' + path;

  // No duplicar estado en el historial
  if (!skipPush && path !== currentRoute) {
    const method = replace ? 'replaceState' : 'pushState';
    window.history[method]({ path }, '', path);
  }
  currentRoute = path;

  // Matching de rutas
  if (path === '/' || path === '') {
    showSection('landing');
  } else if (path === '/preferences') {
    showSection('preferences');
  } else if (path === '/festivals') {
    showSection('results');
    switchTab('festivals');
  } else if (path === '/artists') {
    showSection('results');
    switchTab('artists');
  } else if (path === '/admin') {
    if (!isUserAdmin) {
      navigateTo('/festivals', { replace: true });
      return;
    }
    showSection('results');
    switchTab('admin');
  } else if (path.startsWith('/festival/')) {
    const festivalId = path.substring('/festival/'.length);
    if (festivalsData.length > 0) {
      showFestivalDetail(festivalId);
    } else {
      handleDeepLinkFestival(festivalId);
    }
  } else {
    // Ruta desconocida - redirigir segun estado de auth
    navigateTo(currentUser ? '/festivals' : '/', { replace: true });
  }
}

async function handleDeepLinkFestival(festivalId) {
  showSection('loading');
  try {
    let festivalsRes;
    if (currentUser) {
      festivalsRes = await fetch(`/api/user/festivals?region=${currentRegion}`, { credentials: 'include' });
    } else if (isDemo) {
      festivalsRes = await fetch(`/api/demo/festivals?region=${currentRegion}`);
    } else {
      navigateTo('/', { replace: true });
      return;
    }
    const data = await festivalsRes.json();
    renderFestivals(data.festivals);

    const festival = festivalsData.find(f => f.id === festivalId);
    if (festival) {
      showFestivalDetail(festivalId);
    } else {
      navigateTo('/festivals', { replace: true });
    }
  } catch (err) {
    console.error('Error loading festival detail:', err);
    navigateTo('/festivals', { replace: true });
  }
}

async function handleInitialRoute() {
  const path = window.location.pathname;

  if (path === '/preferences') {
    navigateTo('/preferences', { replace: true });
  } else if (path === '/artists') {
    await loadUserFestivals(false);
    navigateTo('/artists', { replace: true });
  } else if (path === '/admin') {
    await loadUserFestivals(false);
    navigateTo('/admin', { replace: true });
  } else if (path.startsWith('/festival/')) {
    const festivalId = path.substring('/festival/'.length);
    await handleDeepLinkFestival(festivalId);
  } else {
    // Default: /festivals o cualquier otra ruta
    if (myArtists.length > 0 || myGenres.length > 0) {
      await loadUserFestivals(false);
      navigateTo('/festivals', { replace: true });
    } else {
      navigateTo('/preferences', { replace: true });
    }
  }
}

function goToPreferences() {
  navigateTo('/preferences');
}

// ==========================================
// Autenticacion
// ==========================================

async function checkAuth() {
  try {
    const response = await fetch('/auth/me', { credentials: 'include' });
    const data = await response.json();

    if (data.user) {
      currentUser = data.user;
      updateUserUI();
      await loadUserPreferences();
      await checkUserRole(); // Verificar si es admin

      // Respetar la URL actual del browser para deep links
      await handleInitialRoute();
    } else {
      navigateTo('/', { replace: true });
    }
  } catch (err) {
    console.error('Error checking auth:', err);
    navigateTo('/', { replace: true });
  }
}

// ==========================================
// Auth con Email/Password
// ==========================================

function switchAuthTab(tab) {
  // Update tab buttons
  document.querySelectorAll('.auth-tab').forEach(t => t.classList.remove('active'));
  document.querySelector(`.auth-tab[data-auth="${tab}"]`)?.classList.add('active');

  // Update form visibility
  document.querySelectorAll('.auth-form').forEach(f => f.classList.remove('active'));
  document.getElementById(`auth-${tab}`)?.classList.add('active');

  // Clear errors
  document.getElementById('login-error').textContent = '';
  document.getElementById('register-error').textContent = '';
}

async function handleLogin(e) {
  e.preventDefault();
  const email = document.getElementById('login-email').value;
  const password = document.getElementById('login-password').value;
  const errorDiv = document.getElementById('login-error');

  errorDiv.textContent = '';

  try {
    const response = await fetch('/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ email, password })
    });

    const data = await response.json();

    if (!response.ok) {
      errorDiv.textContent = data.error || 'Error al iniciar sesión';
      return;
    }

    // Login exitoso
    currentUser = data.user;
    updateUserUI();
    await loadUserPreferences();
    navigateTo('/preferences');
  } catch (err) {
    errorDiv.textContent = 'Error de conexión';
  }
}

async function handleRegister(e) {
  e.preventDefault();
  const name = document.getElementById('register-name').value;
  const email = document.getElementById('register-email').value;
  const password = document.getElementById('register-password').value;
  const passwordConfirm = document.getElementById('register-password-confirm').value;
  const errorDiv = document.getElementById('register-error');

  errorDiv.textContent = '';

  // Validar que las contraseñas coincidan
  if (password !== passwordConfirm) {
    errorDiv.textContent = 'Las contraseñas no coinciden';
    return;
  }

  try {
    const response = await fetch('/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ email, password, name })
    });

    const data = await response.json();

    if (!response.ok) {
      errorDiv.textContent = data.error || 'Error al registrar';
      return;
    }

    // Registro exitoso
    currentUser = data.user;
    updateUserUI();
    await loadUserPreferences();
    navigateTo('/preferences');
  } catch (err) {
    errorDiv.textContent = 'Error de conexión';
  }
}

function loginWithGoogle() {
  window.location.href = '/auth/google';
}

async function logout() {
  if (currentUser) {
    try {
      await fetch('/auth/logout', {
        method: 'POST',
        credentials: 'include',
      });
    } catch (err) {
      console.error('Error logging out:', err);
    }
  }

  currentUser = null;
  isDemo = false;
  myArtists = [];
  myGenres = [];
  myFavoriteFestivals = [];
  navigateTo('/', { replace: true });
}

function updateUserUI() {
  if (isDemo) {
    elements.userName.textContent = 'Demo user';
    return;
  }
  if (currentUser) {
    elements.userName.textContent = currentUser.name || currentUser.email;
  }
}

// ==========================================
// Modo Demo
// ==========================================

async function startDemo() {
  isDemo = true;
  // Arrancar limpio: sin esto, favs de una sesion anterior contaminarian el demo
  // (logout() resetea, pero entrar al demo no pasaba por ahi si no habia sesion).
  myFavoriteFestivals = [];
  updateUserUI();
  showSection('loading');

  try {
    const [artistsRes, festivalsRes] = await Promise.all([
      fetch('/api/demo/artists'),
      fetch(`/api/demo/festivals?region=${currentRegion}`),
    ]);

    if (!artistsRes.ok || !festivalsRes.ok) {
      const failedResponse = !artistsRes.ok ? artistsRes : festivalsRes;
      const errorData = await failedResponse.json().catch(() => ({}));
      throw new Error(errorData.error || `Error HTTP ${failedResponse.status}`);
    }

    const artistsData = await artistsRes.json();
    const festivalsData = await festivalsRes.json();

    if (!Array.isArray(artistsData.artists) || !Array.isArray(festivalsData.festivals)) {
      throw new Error('La respuesta del demo no tiene el formato esperado');
    }

    hydrateDemoFavorites(festivalsData.festivals);
    renderUserArtists(artistsData.artists, true);
    renderFestivals(festivalsData.festivals);
    navigateTo('/festivals');
  } catch (err) {
    console.error('Error loading demo:', err);
    isDemo = false;
    showError(err.message || 'Error al cargar el modo demo');
  }
}

// ==========================================
// Preferencias de Usuario
// ==========================================

async function loadUserPreferences() {
  try {
    const [artistsRes, genresRes, availableGenresRes, favoriteFestivalsRes, lastfmUsernameRes, spotifyConnectionRes] = await Promise.all([
      fetch('/api/user/artists', { credentials: 'include' }),
      fetch('/api/user/genres', { credentials: 'include' }),
      fetch('/api/genres'),
      fetch('/api/user/favorite-festivals', { credentials: 'include' }),
      fetch('/api/user/lastfm-username', { credentials: 'include' }),
      fetch('/api/spotify/connection', { credentials: 'include' }),
    ]);

    const artistsData = await artistsRes.json();
    const genresData = await genresRes.json();
    const availableGenresData = await availableGenresRes.json();
    const favoriteFestivalsData = await favoriteFestivalsRes.json();
    const lastfmUsernameData = await lastfmUsernameRes.json();
    const spotifyConnectionData = await spotifyConnectionRes.json();

    myArtists = artistsData.artists || [];
    myGenres = genresData.genres || [];
    availableGenres = availableGenresData.genres || [];
    myFavoriteFestivals = (favoriteFestivalsData.festivals || []).map(f => f.festival_id);

    // Pre-llenar username de Last.fm si está guardado
    if (lastfmUsernameData.username && elements.lastfmUsername) {
      elements.lastfmUsername.value = lastfmUsernameData.username;
    }
    setSpotifyConnectionState(Boolean(spotifyConnectionData.connected));

    renderMyArtists();
    renderGenreSelector();
    renderMyGenres();
    renderMyFestivals();
  } catch (err) {
    console.error('Error loading preferences:', err);
  }
}

// ==========================================
// Busqueda de Artistas
// ==========================================

function handleArtistSearch(e) {
  const query = e.target.value.trim();

  clearTimeout(searchTimeout);

  if (query.length < 2) {
    elements.searchResults.style.display = 'none';
    return;
  }

  elements.searchResults.innerHTML = '<div class="search-loading">Buscando...</div>';
  elements.searchResults.style.display = 'block';

  searchTimeout = setTimeout(() => searchArtists(query), 300);
}

async function searchArtists(query) {
  try {
    const response = await fetch(`/api/search/artists?q=${encodeURIComponent(query)}`);
    const data = await response.json();

    if (data.artists.length === 0) {
      elements.searchResults.innerHTML = '<div class="search-empty">No se encontraron artistas</div>';
      return;
    }

    elements.searchResults.innerHTML = data.artists
      .map(artist => `
        <div class="search-result-item" data-id="${artist.id}" data-name="${escapeHtml(artist.name)}">
          <div class="search-result-name">${escapeHtml(artist.name)}</div>
          ${artist.disambiguation || artist.country
          ? `<div class="search-result-info">${escapeHtml(artist.disambiguation || '')} ${artist.country ? `(${artist.country})` : ''}</div>`
          : ''
        }
        </div>
      `)
      .join('');

    // Event listeners para resultados
    elements.searchResults.querySelectorAll('.search-result-item').forEach(item => {
      item.addEventListener('click', () => {
        addArtist(item.dataset.name, item.dataset.id);
        elements.artistSearch.value = '';
        elements.searchResults.style.display = 'none';
      });
    });
  } catch (err) {
    console.error('Error searching artists:', err);
    elements.searchResults.innerHTML = '<div class="search-empty">Error al buscar</div>';
  }
}

async function addArtist(name, musicbrainzId) {
  // Verificar si ya existe
  if (myArtists.some(a => a.artist_name.toLowerCase() === name.toLowerCase())) {
    return;
  }

  try {
    const response = await fetch('/api/user/artists', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ artistName: name, musicbrainzId }),
    });

    if (response.ok) {
      const data = await response.json();
      myArtists.push(data.artist);
      renderMyArtists();
    }
  } catch (err) {
    console.error('Error adding artist:', err);
  }
}

async function removeArtist(id) {
  try {
    const response = await fetch(`/api/user/artists/${id}`, {
      method: 'DELETE',
      credentials: 'include',
    });

    if (response.ok) {
      myArtists = myArtists.filter(a => a.id !== id);
      renderMyArtists();
    }
  } catch (err) {
    console.error('Error removing artist:', err);
  }
}

function renderMyArtists() {
  if (myArtists.length === 0) {
    elements.myArtists.innerHTML = '<div class="empty-state"><div class="empty-state-icon">🎵</div><p>Busca y agrega tus artistas favoritos</p></div>';
    return;
  }

  elements.myArtists.innerHTML = myArtists
    .map(artist => `
      <div class="tag">
        <span>${escapeHtml(artist.artist_name)}</span>
        <button class="tag-remove" data-id="${artist.id}">&times;</button>
      </div>
    `)
    .join('');

  elements.myArtists.querySelectorAll('.tag-remove').forEach(btn => {
    btn.addEventListener('click', () => removeArtist(parseInt(btn.dataset.id)));
  });
}

// ==========================================
// Generos
// ==========================================

function renderGenreSelector() {
  const userGenreNames = myGenres.map(g => g.genre.toLowerCase());

  elements.genreSelector.innerHTML = availableGenres
    .map(genre => {
      const isSelected = userGenreNames.includes(genre.toLowerCase());
      return `<button class="genre-option ${isSelected ? 'selected' : ''}" data-genre="${escapeHtml(genre)}">${escapeHtml(genre)}</button>`;
    })
    .join('');

  elements.genreSelector.querySelectorAll('.genre-option').forEach(btn => {
    btn.addEventListener('click', () => toggleGenre(btn.dataset.genre, btn));
  });
}

async function toggleGenre(genre, button) {
  const isSelected = button.classList.contains('selected');

  if (isSelected) {
    // Remover genero
    const genreObj = myGenres.find(g => g.genre.toLowerCase() === genre.toLowerCase());
    if (genreObj) {
      await removeGenre(genreObj.id);
      button.classList.remove('selected');
    }
  } else {
    // Agregar genero
    await addGenre(genre);
    button.classList.add('selected');
  }
}

async function addGenre(genre) {
  try {
    const response = await fetch('/api/user/genres', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ genre }),
    });

    if (response.ok) {
      const data = await response.json();
      myGenres.push(data.genre);
      renderMyGenres();
    }
  } catch (err) {
    console.error('Error adding genre:', err);
  }
}

async function removeGenre(id) {
  try {
    const response = await fetch(`/api/user/genres/${id}`, {
      method: 'DELETE',
      credentials: 'include',
    });

    if (response.ok) {
      myGenres = myGenres.filter(g => g.id !== id);
      renderMyGenres();
    }
  } catch (err) {
    console.error('Error removing genre:', err);
  }
}

function renderMyGenres() {
  if (myGenres.length === 0) {
    elements.myGenres.innerHTML = '';
    return;
  }

  elements.myGenres.innerHTML = myGenres
    .map(genre => `
      <div class="tag">
        <span>${escapeHtml(genre.genre)}</span>
      </div>
    `)
    .join('');
}

// ==========================================
// Festivales Favoritos (Preferencias)
// ==========================================

// Cache de todos los festivales para búsqueda
let allFestivalsCache = null;

async function loadAllFestivalsForSearch() {
  if (allFestivalsCache) return allFestivalsCache;

  try {
    // Cargar catálogo completo de festivales
    const res = await fetch('/api/festivals');
    const data = await res.json();
    allFestivalsCache = data.festivals || [];
    return allFestivalsCache;
  } catch (err) {
    console.error('Error loading festivals for search:', err);
    return [];
  }
}

async function handleFestivalSearch(e) {
  const query = normalizeString(e.target.value);

  clearTimeout(festivalSearchTimeout);

  if (query.length < 2) {
    elements.festivalSearchResults.style.display = 'none';
    return;
  }

  elements.festivalSearchResults.innerHTML = '<div class="search-loading">Buscando...</div>';
  elements.festivalSearchResults.style.display = 'block';

  festivalSearchTimeout = setTimeout(async () => {
    const allFestivals = await loadAllFestivalsForSearch();

    // Filtrar festivales por nombre, ubicación, ciudad o país
    const results = allFestivals.filter(f => {
      const countryName = getCountryName(f.country);
      const searchable = [f.name, f.location, f.city, f.country, countryName]
        .filter(Boolean)
        .map(normalizeString)
        .join(' ');
      return searchable.includes(query);
    });

    if (results.length === 0) {
      elements.festivalSearchResults.innerHTML = '<div class="search-empty">No se encontraron festivales</div>';
      return;
    }

    elements.festivalSearchResults.innerHTML = results
      .slice(0, 10)
      .map(festival => {
        const isAlreadyFavorite = myFavoriteFestivals.includes(festival.id);
        return `
          <div class="search-result-item ${isAlreadyFavorite ? 'already-added' : ''}"
               data-id="${festival.id}"
               data-name="${escapeHtml(festival.name)}">
            <div class="search-result-name">
              ${isAlreadyFavorite ? '♥️ ' : ''}${escapeHtml(festival.name)}
            </div>
            <div class="search-result-info">
              ${getCountryFlag(festival.country)} ${escapeHtml(festival.location)}
            </div>
          </div>
        `;
      })
      .join('');

    // Event listeners para resultados
    elements.festivalSearchResults.querySelectorAll('.search-result-item:not(.already-added)').forEach(item => {
      item.addEventListener('click', async () => {
        await addFestivalToFavorites(item.dataset.id);
        elements.festivalSearch.value = '';
        elements.festivalSearchResults.style.display = 'none';
      });
    });
  }, 200);
}

async function addFestivalToFavorites(festivalId) {
  if (myFavoriteFestivals.includes(festivalId)) return;

  try {
    const response = await fetch('/api/user/favorite-festivals', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ festivalId }),
    });

    if (response.ok) {
      myFavoriteFestivals.push(festivalId);
      renderMyFestivals();
      // Si estamos en la vista de resultados, actualizar el grid
      if (elements.results.style.display !== 'none') {
        const filtered = filterFestivals(festivalsData);
        renderFestivalsGrid(filtered);
      }
    }
  } catch (err) {
    console.error('Error adding festival to favorites:', err);
  }
}

async function removeFestivalFromFavorites(festivalId) {
  try {
    const response = await fetch(`/api/user/favorite-festivals/${encodeURIComponent(festivalId)}`, {
      method: 'DELETE',
      credentials: 'include',
    });

    if (response.ok) {
      myFavoriteFestivals = myFavoriteFestivals.filter(id => id !== festivalId);
      renderMyFestivals();
      // Si estamos en la vista de resultados, actualizar el grid
      if (elements.results.style.display !== 'none') {
        const filtered = filterFestivals(festivalsData);
        renderFestivalsGrid(filtered);
      }
    }
  } catch (err) {
    console.error('Error removing festival from favorites:', err);
  }
}

async function toggleFestivalFavorite(festivalId) {
  if (myFavoriteFestivals.includes(festivalId)) {
    await removeFestivalFromFavorites(festivalId);
  } else {
    await addFestivalToFavorites(festivalId);
  }
}

async function renderMyFestivals() {
  if (!elements.myFestivals) return;

  if (myFavoriteFestivals.length === 0) {
    elements.myFestivals.innerHTML = '<div class="empty-state"><div class="empty-state-icon">🎪</div><p>Busca y agrega tus festivales favoritos</p></div>';
    return;
  }

  // Cargar info de festivales si no la tenemos
  const allFestivals = await loadAllFestivalsForSearch();

  elements.myFestivals.innerHTML = myFavoriteFestivals
    .map(festivalId => {
      const festival = allFestivals.find(f => f.id === festivalId);
      const name = festival ? festival.name : festivalId;
      const flag = festival ? getCountryFlag(festival.country) : '';
      return `
        <div class="tag festival-tag">
          <span>${flag} ${escapeHtml(name)}</span>
          <button class="tag-remove" data-id="${festivalId}">&times;</button>
        </div>
      `;
    })
    .join('');

  elements.myFestivals.querySelectorAll('.tag-remove').forEach(btn => {
    btn.addEventListener('click', () => removeFestivalFromFavorites(btn.dataset.id));
  });
}

// ==========================================
// Festivales
// ==========================================

async function loadUserFestivals(navigate = true) {
  showSection('loading');

  try {
    const [artistsRes, festivalsRes] = await Promise.all([
      fetch('/api/user/artists', { credentials: 'include' }),
      fetch(`/api/user/festivals?region=${currentRegion}`, { credentials: 'include' }),
    ]);

    const artistsData = await artistsRes.json();
    const festivalsData = await festivalsRes.json();

    const artists = artistsData.artists.map(a => ({
      name: a.artist_name,
      image: null,
    }));

    renderUserArtists(artists, false);
    renderFestivals(festivalsData.festivals);
    if (navigate) {
      navigateTo('/festivals');
    }
  } catch (err) {
    console.error('Error loading festivals:', err);
    showError('Error al cargar los festivales');
  }
}

// Cargar solo festivales (para cambio de región)
async function loadFestivals() {
  // Mostrar loading en el grid
  elements.festivalsGrid.innerHTML = `
    <div class="loading-festivals">
      <div class="mini-loader"></div>
      <span>Cargando festivales...</span>
    </div>
  `;

  try {
    const endpoint = isDemo
      ? `/api/demo/festivals?region=${currentRegion}`
      : `/api/user/festivals?region=${currentRegion}`;

    const response = await fetch(endpoint, isDemo ? {} : { credentials: 'include' });
    const data = await response.json();

    // En demo, cada cambio de region trae sus favs: mergearlos (ver helper)
    if (isDemo) hydrateDemoFavorites(data.festivals);

    renderFestivals(data.festivals);
  } catch (err) {
    console.error('Error loading festivals:', err);
    elements.festivalsGrid.innerHTML = '<div class="error-state">Error al cargar los festivales</div>';
  }
}

// El backend manda isFavorite en cada festival del demo (server.js), pero el
// frontend nunca lo cargaba a myFavoriteFestivals: el usuario logueado lo hace
// en loadUserPreferences via /api/user/favorite-festivals, y el demo no pasaba
// por ahi. Sin esto, el filtro "solo favoritos" en demo filtraba todo.
// Merge y no reemplazo: cada region trae solo sus festivales (startDemo carga
// la actual, loadFestivals el resto al cambiar de region).
function hydrateDemoFavorites(festivals) {
  for (const f of festivals || []) {
    if (f.isFavorite && !myFavoriteFestivals.includes(f.id)) {
      myFavoriteFestivals.push(f.id);
    }
  }
}

function renderUserArtists(artists, isDemoMode) {
  // Paso 5 (09/10): el bloque "Tus Top Artistas" salio del home, asi que
  // #artists-list ya no existe. La funcion queda como no-op para no tocar a
  // sus 2 callers (demo y loadUserFestivals siguen pasando por aca).
  if (!elements.artistsList) return;

  const demoNotice = isDemoMode
    ? `<div class="demo-badge">${t('results.demoBadge')}</div>`
    : '';

  if (artists.length === 0) {
    elements.artistsList.innerHTML = demoNotice + '<div class="empty-state"><p>Agrega artistas para ver tu compatibilidad</p></div>';
    return;
  }

  elements.artistsList.innerHTML = demoNotice + artists
    .slice(0, 15)
    .map(artist => `
      <div class="artist-tag">
        ${artist.image ? `<img src="${artist.image}" alt="${escapeHtml(artist.name)}" onerror="this.style.display='none'">` : ''}
        ${escapeHtml(artist.name)}
      </div>
    `)
    .join('');

  if (artists.length > 15) {
    elements.artistsList.innerHTML += `
      <div class="artist-tag" style="background: transparent; color: var(--text-muted);">
        +${artists.length - 15} mas
      </div>
    `;
  }
}

function renderFestivals(festivals) {
  // Guardar datos originales (sin filtrar)
  festivalsData = festivals;

  // Actualizar opciones de filtros
  updateCountryOptions();
  if (!currentCountry && currentRegion !== 'global') {
    const countryCandidate = preferredCountry || detectedCountry;
    if (countryCandidate && festivals.some(f => f.country === countryCandidate)) {
      currentCountry = countryCandidate;
    }
  }
  if (elements.countryFilter) elements.countryFilter.value = currentCountry;
  updateCityOptions();

  // Aplicar filtros y renderizar
  const filtered = filterFestivals(festivals);
  renderFestivalsGrid(filtered);
}

function renderFestivalsGrid(festivals) {
  const statusConfig = {
    'confirmed': { label: 'Lineup confirmado', class: 'confirmed' },
    'partial': { label: 'Lineup parcial', class: 'partial' },
    'unannounced': { label: 'Lineup por anunciar', class: 'unannounced' },
    'hiatus': { label: 'Sin edición 2026', class: 'hiatus' }
  };

  elements.festivalsGrid.innerHTML = festivals
    .map(festival => {
      const status = statusConfig[festival.lineupStatus] || statusConfig['unannounced'];
      const isUnannounced = festival.lineupStatus === 'unannounced';
      const isHiatus = festival.lineupStatus === 'hiatus';
      const noMatch = isUnannounced || isHiatus;
      const matchDisplay = noMatch ? 'N/A' : `${festival.matchPercentage}%`;
      const matchBarWidth = noMatch ? 0 : festival.matchPercentage;
      const isFavorite = myFavoriteFestivals.includes(festival.id);

      return `
      <div class="festival-card">
        <div class="festival-image-container">
          <img class="festival-image" src="${festival.image}" alt="${escapeHtml(festival.name)}"
               onerror="this.src='https://images.unsplash.com/photo-1459749411175-04bf5292ceea?w=800'">
          ${!isDemo ? `
            <button class="favorite-btn ${isFavorite ? 'active' : ''}"
                    data-festival-id="${festival.id}"
                    title="${isFavorite ? 'Quitar de favoritos' : 'Agregar a favoritos'}">
              ${isFavorite ? '♥️' : '♡'}
            </button>
          ` : ''}
        </div>
        <div class="festival-content">
          <div class="festival-header">
            <div>
              <h3 class="festival-name">${escapeHtml(festival.name)}</h3>
              <p class="festival-location">
                <span class="flag">${getCountryFlag(festival.country)}</span>
                ${escapeHtml(festival.location)}
              </p>
            </div>
            <div class="festival-meta">
              <span class="lineup-status ${status.class}">${status.label}</span>
              <span class="festival-dates">${escapeHtml(festival.dates)}</span>
            </div>
          </div>

          <div class="match-container">
            <div class="match-header">
              <span class="match-label">Compatibilidad</span>
              <span class="match-percentage ${isUnannounced ? 'na' : ''}">${matchDisplay}</span>
            </div>
            <div class="match-bar">
              <div class="match-bar-fill" style="width: ${matchBarWidth}%"></div>
            </div>
          </div>

          ${isHiatus ? `
          <div class="artists-common hiatus-note">
            <p class="no-match">${festival.note || 'Sin edición este año'}</p>
          </div>
          ` : isUnannounced ? `
          <div class="artists-common">
            <p class="no-match">Lineup pendiente de anunciar</p>
          </div>
          ` : `
          <div class="artists-common">
            <p class="artists-common-title">
              ${festival.matchedArtists > 0
          ? `${festival.matchedArtists} artista${festival.matchedArtists > 1 ? 's' : ''} en comun:`
          : 'Sin artistas en comun'}
            </p>
            ${festival.artistsInCommon.length > 0
          ? `<div class="artists-common-list">
                  ${festival.artistsInCommon.slice(0, 8).map(artist =>
            `<span class="artist-common-tag">${escapeHtml(artist)}</span>`
          ).join('')}
                  ${festival.artistsInCommon.length > 8
            ? `<span class="artist-common-tag">+${festival.artistsInCommon.length - 8}</span>`
            : ''}
                </div>`
          : '<p class="no-match">Quizas descubras nuevos artistas</p>'
        }
          </div>
          `}

          <div class="festival-links-row">
            <a href="/festival/${festival.id}" class="festival-detail-link" data-festival-id="${festival.id}">Ver mas info +</a>
            <a href="/go/sitio/${encodeURIComponent(festival.id)}" target="_blank" rel="noopener noreferrer" class="festival-link-official">Sitio oficial ↗</a>
          </div>
        </div>
      </div>
    `})
    .join('');

  // Event listeners para botones de favoritos
  elements.festivalsGrid.querySelectorAll('.favorite-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      toggleFestivalFavorite(btn.dataset.festivalId);
    });
  });
}

// Renderizar festivales en vista tabla compacta
function renderFestivalsTable(festivals) {
  const statusConfig = {
    'confirmed': { label: 'Confirmado', class: 'confirmed' },
    'partial': { label: 'Parcial', class: 'partial' },
    'unannounced': { label: 'Por anunciar', class: 'unannounced' },
    'hiatus': { label: 'Sin edicion', class: 'hiatus' }
  };

  elements.festivalsTableTbody.innerHTML = festivals
    .map(festival => {
      const status = statusConfig[festival.lineupStatus] || statusConfig['unannounced'];
      const isUnannounced = festival.lineupStatus === 'unannounced';
      const isHiatus = festival.lineupStatus === 'hiatus';
      const noMatch = isUnannounced || isHiatus;
      const matchDisplay = noMatch ? 'N/A' : `${festival.matchPercentage}%`;
      const isFavorite = myFavoriteFestivals.includes(festival.id);

      // Mostrar hasta 3 artistas en comun
      const artistsPreview = festival.artistsInCommon && festival.artistsInCommon.length > 0
        ? festival.artistsInCommon.slice(0, 3).map(a => escapeHtml(a)).join(', ') +
        (festival.artistsInCommon.length > 3 ? ` +${festival.artistsInCommon.length - 3}` : '')
        : '-';

      return `
        <tr>
          <td>
            <div class="festival-name-cell">
              <a href="/festival/${festival.id}" class="festival-detail-link" data-festival-id="${festival.id}">
                <strong>${escapeHtml(festival.name)}</strong>
              </a>
              <a href="/go/sitio/${encodeURIComponent(festival.id)}" target="_blank" rel="noopener noreferrer" class="festival-link-icon" title="Ir al sitio oficial">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                  <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"></path>
                  <polyline points="15 3 21 3 21 9"></polyline>
                  <line x1="10" y1="14" x2="21" y2="3"></line>
                </svg>
              </a>
            </div>
            <span class="lineup-status-badge ${status.class}">${status.label}</span>
          </td>
          <td>
            <span class="flag">${getCountryFlag(festival.country)}</span>
            ${escapeHtml(festival.location)}
          </td>
          <td>${escapeHtml(festival.dates)}</td>
          <td>
            <span class="match-badge ${noMatch ? 'na' : ''}">${matchDisplay}</span>
          </td>
          <td class="artists-cell">${artistsPreview}</td>
          <td>
            ${!isDemo ? `
              <button class="favorite-btn-table ${isFavorite ? 'active' : ''}"
                      data-festival-id="${festival.id}"
                      title="${isFavorite ? 'Quitar de favoritos' : 'Agregar a favoritos'}">
                ${isFavorite ? '♥️' : '♡'}
              </button>
            ` : ''}
          </td>
        </tr>
      `;
    })
    .join('');

  // Event listeners para botones de favoritos en tabla
  elements.festivalsTableTbody.querySelectorAll('.favorite-btn-table').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      toggleFestivalFavorite(btn.dataset.festivalId);
    });
  });
}

// ==========================================
// Tabs
// ==========================================

function switchTab(tabName) {
  // Actualizar URL si el usuario cambia de tab directamente
  const tabPaths = { festivals: '/festivals', artists: '/artists', admin: '/admin' };
  const targetPath = tabPaths[tabName];
  if (targetPath && currentRoute !== targetPath) {
    window.history.pushState({ path: targetPath }, '', targetPath);
    currentRoute = targetPath;
  }

  // Actualizar botones de tabs
  elements.tabs.forEach(tab => {
    tab.classList.toggle('active', tab.dataset.tab === tabName);
  });

  // Mostrar/ocultar contenido
  elements.tabFestivals.classList.toggle('active', tabName === 'festivals');
  elements.tabArtists.classList.toggle('active', tabName === 'artists');
  if (elements.tabAdminContent) {
    elements.tabAdminContent.classList.toggle('active', tabName === 'admin');
  }

  // Mostrar view-toggle solo en tab festivales
  const viewToggle = document.getElementById('view-toggle');
  if (viewToggle) {
    viewToggle.style.display = tabName === 'festivals' ? 'flex' : 'none';
  }

  // Paso 6 (09/10): el filtro "solo favoritos" tambien solo tiene sentido en
  // el tab festivales (en Mis Artistas todo ya son favoritos, y en admin no
  // hay lista que filtrar). Mismo patron que el view-toggle.
  const favoritesOnly = document.querySelector('.favorites-only');
  if (favoritesOnly) {
    favoritesOnly.style.display = tabName === 'festivals' ? 'inline-flex' : 'none';
  }

  // Si es tab de artistas, cargar tour dates
  if (tabName === 'artists') {
    loadArtistsTours();
  }

  // Si es tab de admin, cargar sugerencias
  if (tabName === 'admin' && isUserAdmin) {
    loadAdminSuggestions();
    // Contadores de los tabs (usuarios, sugerencias) y badge de propuestas:
    // se piden al entrar al panel, no solo al abrir cada tab.
    loadAdminTabCounts();
    loadProposalPendingCount();
    loadFlyerPendingCount();
    // Al abrir el panel, cargar el contenido del tab interno activo. Sin esto,
    // Usuarios quedaba visible pero vacío hasta hacer click en "Usuarios".
    switchAdminTab(currentAdminTab);
  }
}

// ==========================================
// Region Selector
// ==========================================

function switchRegion(region) {
  if (region === currentRegion) return;

  currentRegion = region;
  currentCountry = '';
  currentCity = '';
  preferredCountry = '';
  try {
    localStorage.setItem('festivalMatchRegion', region);
    localStorage.removeItem('festivalMatchCountry');
  } catch (err) {
    // La selección sigue funcionando durante esta sesión.
  }

  // Reset filtros en cascada
  currentCountry = '';
  currentCity = '';
  if (elements.countryFilter) elements.countryFilter.value = '';
  if (elements.cityFilter) elements.cityFilter.value = '';

  // No hay botones que actualizar: el desplegable ya muestra la region elegida

  // Recargar datos con la nueva región
  if (currentUser || isDemo) {
    // Recargar festivales
    loadFestivals();

    // Limpiar cache de tours y recargar si estamos en tab de artistas
    artistTourData = {};
    artistsToursPending = 0;
    if (elements.tabArtists.classList.contains('active')) {
      loadArtistsTours();
    }
  }
}

// Obtener nombre de región para mostrar
function getRegionDisplayName(region) {
  const names = {
    global: 'Global',
    europe: 'Europa',
    usa: 'USA',
    latam: 'Latinoamérica'
  };
  return names[region] || region;
}

// ==========================================
// Filtros en Cascada (País/Ciudad)
// ==========================================

// Nombres de pais localizados sin mantener 19 traducciones x 3 idiomas a mano:
// Intl.DisplayNames los da desde el codigo ISO en el idioma activo (<html lang>,
// que i18n.js mantiene al dia). COUNTRY_INFO queda como fuente de banderas
// (y fallback si el codigo no existe).
function getCountryName(code) {
  try {
    const lang = document.documentElement.lang || 'es';
    const name = new Intl.DisplayNames([lang], { type: 'region' }).of(code);
    if (name) return name;
  } catch (err) { /* codigo desconocido: fallback abajo */ }
  return (COUNTRY_INFO[code] && COUNTRY_INFO[code].name) || code;
}

function updateCountryOptions() {
  if (!elements.countryFilter || !festivalsData.length) return;

  // Obtener países únicos de los festivales cargados
  const countries = [...new Set(festivalsData.map(f => f.country))].sort();

  // Contar festivales por país
  const countByCountry = {};
  festivalsData.forEach(f => {
    countByCountry[f.country] = (countByCountry[f.country] || 0) + 1;
  });

  // Generar opciones (textos via i18n, nombres via Intl.DisplayNames)
  let html = `<option value="">${t('results.allCountries')}</option>`;
  countries.forEach(code => {
    const info = COUNTRY_INFO[code] || { flag: '🏳️' };
    const count = countByCountry[code];
    html += `<option value="${code}">${info.flag} ${getCountryName(code)} (${count})</option>`;
  });

  // Preservar la seleccion: el rebuild (carga inicial o cambio de idioma) la
  // pisaba visualmente aunque el filtro logico (currentCountry) seguia aplicado
  const selected = elements.countryFilter.value;
  elements.countryFilter.innerHTML = html;
  elements.countryFilter.value = selected;
}

function updateCityOptions() {
  if (!elements.cityFilter || !festivalsData.length) return;

  // Filtrar por país si está seleccionado
  const filtered = currentCountry
    ? festivalsData.filter(f => f.country === currentCountry)
    : festivalsData;

  // Obtener ciudades únicas
  const cities = [...new Set(filtered.map(f => f.city))].sort();

  // Contar festivales por ciudad
  const countByCity = {};
  filtered.forEach(f => {
    countByCity[f.city] = (countByCity[f.city] || 0) + 1;
  });

  // Generar opciones
  let html = `<option value="">${t('results.allCities')}</option>`;
  cities.forEach(city => {
    const count = countByCity[city];
    html += `<option value="${city}">${city} (${count})</option>`;
  });

  // Preservar la seleccion (igual que en paises)
  const selected = elements.cityFilter.value;
  elements.cityFilter.innerHTML = html;
  elements.cityFilter.value = selected;
}

function handleCountryChange() {
  currentCountry = elements.countryFilter.value;
  preferredCountry = currentCountry;
  try {
    if (currentCountry) localStorage.setItem('festivalMatchCountry', currentCountry);
    else localStorage.removeItem('festivalMatchCountry');
  } catch (err) {
    // El filtro sigue funcionando durante esta sesión.
  }
  currentCity = ''; // Reset ciudad al cambiar país
  if (elements.cityFilter) elements.cityFilter.value = '';

  updateCityOptions();
  applyFiltersAndRender();
}

function handleCityChange() {
  currentCity = elements.cityFilter.value;
  applyFiltersAndRender();
}

function filterFestivals(festivals) {
  return festivals.filter(f => {
    if (showFavoritesOnly && !myFavoriteFestivals.includes(f.id)) return false;
    if (currentCountry && f.country !== currentCountry) return false;
    if (currentCity && f.city !== currentCity) return false;
    if (currentFestivalSearch) {
      // Se compara normalizado (sin acentos ni mayúsculas) de los dos lados:
      // así "sonar" encuentra "Sónar" y "Sónar" también lo encuentra.
      const searchableText = normalizeString(
        [f.name, f.city, f.country, f.location].filter(Boolean).join(' ')
      );
      if (!searchableText.includes(normalizeString(currentFestivalSearch))) return false;
    }
    return true;
  });
}

function applyFiltersAndRender() {
  const filtered = filterFestivals(festivalsData);
  renderFestivalsGrid(filtered);
  renderCalendar(); // Actualizar calendario también
}

// ==========================================
// Calendario de Festivales
// ==========================================

function switchFestivalsView(view) {
  // Actualizar botones
  elements.viewBtns.forEach(btn => {
    btn.classList.toggle('active', btn.dataset.view === view);
  });

  // Mostrar/ocultar vistas
  elements.festivalsListView?.classList.toggle('active', view === 'grid');
  elements.festivalsTableView?.classList.toggle('active', view === 'table');
  elements.festivalsCalendarView?.classList.toggle('active', view === 'calendar');

  // Si es tabla, renderizar
  if (view === 'table' && festivalsData.length > 0) {
    const filtered = filterFestivals(festivalsData);
    renderFestivalsTable(filtered);
  }

  // Si es calendario, renderizar
  if (view === 'calendar' && festivalsData.length > 0) {
    renderCalendar();
  }
}

function navigateCalendar(direction) {
  calendarMonth += direction;

  if (calendarMonth > 11) {
    calendarMonth = 0;
    calendarYear++;
  } else if (calendarMonth < 0) {
    calendarMonth = 11;
    calendarYear--;
  }

  renderCalendar();
}

function renderCalendar() {
  if (!elements.calendarGrid) return;

  const monthNames = [
    'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
    'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'
  ];

  const dayNames = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];

  // Actualizar titulo
  elements.calendarMonthTitle.textContent = `${monthNames[calendarMonth]} ${calendarYear}`;

  // Obtener primer día del mes y cantidad de días
  const firstDay = new Date(calendarYear, calendarMonth, 1);
  const lastDay = new Date(calendarYear, calendarMonth + 1, 0);
  const daysInMonth = lastDay.getDate();

  // Ajustar para que lunes sea 0
  let startDayOfWeek = firstDay.getDay() - 1;
  if (startDayOfWeek < 0) startDayOfWeek = 6;

  // Parsear fechas de festivales (aplicando filtros)
  const filteredFestivals = filterFestivals(festivalsData);
  const festivalEvents = parseFestivalDates(filteredFestivals);

  // Construir grid
  let html = '';

  // Headers de días
  dayNames.forEach(day => {
    html += `<div class="calendar-day-header">${day}</div>`;
  });

  // Días vacíos al inicio
  for (let i = 0; i < startDayOfWeek; i++) {
    html += '<div class="calendar-day empty"></div>';
  }

  // Días del mes
  const today = new Date();
  for (let day = 1; day <= daysInMonth; day++) {
    const date = new Date(calendarYear, calendarMonth, day);
    const isToday = date.toDateString() === today.toDateString();
    const dateStr = `${calendarYear}-${String(calendarMonth + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;

    // Encontrar festivales en este día
    const dayFestivals = festivalEvents.filter(f => {
      const start = new Date(f.startDate);
      const end = new Date(f.endDate);
      return date >= start && date <= end;
    });

    html += `
      <div class="calendar-day ${isToday ? 'today' : ''}">
        <div class="calendar-day-number">${day}</div>
        <div class="calendar-events">
          ${dayFestivals.slice(0, 3).map(f => {
      const matchClass = getMatchClass(f.matchPercentage, f.lineupStatus);
      const flag = getCountryFlag(f.country);
      return `
              <a href="${f.website}" target="_blank" rel="noopener"
                 class="calendar-event ${matchClass}"
                 title="${f.name} - ${f.location}">
                <span class="calendar-event-name">${f.name}</span>
                <span class="calendar-event-location">${flag} ${f.location}</span>
              </a>
            `;
    }).join('')}
          ${dayFestivals.length > 3 ? `<span class="calendar-event low-match">+${dayFestivals.length - 3} más</span>` : ''}
        </div>
      </div>
    `;
  }

  // Días vacíos al final para completar la semana
  const totalCells = startDayOfWeek + daysInMonth;
  const remainingCells = (7 - (totalCells % 7)) % 7;
  for (let i = 0; i < remainingCells; i++) {
    html += '<div class="calendar-day empty"></div>';
  }

  elements.calendarGrid.innerHTML = html;

  // Renderizar leyenda
  renderCalendarLegend();
}

function parseFestivalDates(festivals) {
  const events = [];

  festivals.forEach(festival => {
    const dates = festival.dates;

    // Parsear diferentes formatos de fecha
    // "3-7 Junio 2026" -> startDate, endDate
    // "17-19 & 24-26 Julio 2026" -> múltiples rangos
    // "27 Junio - 4 Julio 2026" -> rango entre meses
    // "Mayo 2026" -> mes completo

    const monthMap = {
      'enero': 0, 'febrero': 1, 'marzo': 2, 'abril': 3,
      'mayo': 4, 'junio': 5, 'julio': 6, 'agosto': 7,
      'septiembre': 8, 'octubre': 9, 'noviembre': 10, 'diciembre': 11
    };

    // Caso: "Mayo 2026" (solo mes)
    const monthOnlyMatch = dates.match(/^(\w+)\s+(\d{4})$/i);
    if (monthOnlyMatch) {
      const month = monthMap[monthOnlyMatch[1].toLowerCase()];
      const year = parseInt(monthOnlyMatch[2]);
      if (month !== undefined) {
        events.push({
          ...festival,
          startDate: new Date(year, month, 1),
          endDate: new Date(year, month + 1, 0)
        });
      }
      return;
    }

    // Caso: "24 Octubre 2026" (un solo día)
    const singleDayMatch = dates.match(/^\s*(\d{1,2})\s+(\w+)\s+(\d{4})\s*$/i);
    if (singleDayMatch) {
      const day = parseInt(singleDayMatch[1]);
      const month = monthMap[singleDayMatch[2].toLowerCase()];
      const year = parseInt(singleDayMatch[3]);

      if (month !== undefined) {
        const eventDate = new Date(year, month, day);
        events.push({
          ...festival,
          startDate: eventDate,
          endDate: eventDate
        });
      }
      return;
    }

    // Caso: "27 Junio - 4 Julio 2026" (rango entre meses)
    const crossMonthMatch = dates.match(/(\d+)\s+(\w+)\s*-\s*(\d+)\s+(\w+)\s+(\d{4})/i);
    if (crossMonthMatch) {
      const startDay = parseInt(crossMonthMatch[1]);
      const startMonth = monthMap[crossMonthMatch[2].toLowerCase()];
      const endDay = parseInt(crossMonthMatch[3]);
      const endMonth = monthMap[crossMonthMatch[4].toLowerCase()];
      const year = parseInt(crossMonthMatch[5]);

      if (startMonth !== undefined && endMonth !== undefined) {
        events.push({
          ...festival,
          startDate: new Date(year, startMonth, startDay),
          endDate: new Date(year, endMonth, endDay)
        });
      }
      return;
    }

    // Caso: "17-19 & 24-26 Julio 2026" (múltiples rangos)
    if (dates.includes('&')) {
      const parts = dates.split('&');
      const yearMatch = dates.match(/(\d{4})/);
      const monthMatch = dates.match(/(\w+)\s+\d{4}/i);

      if (yearMatch && monthMatch) {
        const year = parseInt(yearMatch[1]);
        const month = monthMap[monthMatch[1].toLowerCase()];

        if (month !== undefined) {
          parts.forEach(part => {
            const rangeMatch = part.trim().match(/(\d+)-(\d+)/);
            if (rangeMatch) {
              events.push({
                ...festival,
                startDate: new Date(year, month, parseInt(rangeMatch[1])),
                endDate: new Date(year, month, parseInt(rangeMatch[2]))
              });
            }
          });
        }
      }
      return;
    }

    // Caso: "3-7 Junio 2026" (rango simple)
    const simpleRangeMatch = dates.match(/(\d+)-(\d+)\s+(\w+)\s+(\d{4})/i);
    if (simpleRangeMatch) {
      const startDay = parseInt(simpleRangeMatch[1]);
      const endDay = parseInt(simpleRangeMatch[2]);
      const month = monthMap[simpleRangeMatch[3].toLowerCase()];
      const year = parseInt(simpleRangeMatch[4]);

      if (month !== undefined) {
        events.push({
          ...festival,
          startDate: new Date(year, month, startDay),
          endDate: new Date(year, month, endDay)
        });
      }
      return;
    }

    // Caso: "26-28 Junio 2026" (otro formato simple)
    const altRangeMatch = dates.match(/(\d+)-(\d+)\s+(\w+)\s+(\d{4})/i);
    if (altRangeMatch) {
      const startDay = parseInt(altRangeMatch[1]);
      const endDay = parseInt(altRangeMatch[2]);
      const month = monthMap[altRangeMatch[3].toLowerCase()];
      const year = parseInt(altRangeMatch[4]);

      if (month !== undefined) {
        events.push({
          ...festival,
          startDate: new Date(year, month, startDay),
          endDate: new Date(year, month, endDay)
        });
      }
    }
  });

  return events;
}

function getMatchClass(matchPercentage, lineupStatus) {
  if (lineupStatus === 'unannounced') return 'unannounced';
  if (lineupStatus === 'hiatus') return 'hiatus';
  if (matchPercentage >= 20) return 'high-match';
  if (matchPercentage >= 5) return 'medium-match';
  return 'low-match';
}

function renderCalendarLegend() {
  if (!elements.calendarLegend) return;

  elements.calendarLegend.innerHTML = `
    <div class="legend-item">
      <div class="legend-color high"></div>
      <span>Alta compatibilidad (20%+)</span>
    </div>
    <div class="legend-item">
      <div class="legend-color medium"></div>
      <span>Media compatibilidad (5-20%)</span>
    </div>
    <div class="legend-item">
      <div class="legend-color low"></div>
      <span>Baja compatibilidad (&lt;5%)</span>
    </div>
    <div class="legend-item">
      <div class="legend-color unannounced"></div>
      <span>Lineup por anunciar</span>
    </div>
  `;
}

// ==========================================
// Artistas con Tour Dates
// ==========================================

function handleArtistSearchTab(e) {
  const query = e.target.value.trim();

  clearTimeout(searchTimeoutTab);

  if (query.length < 2) {
    elements.searchResultsTab.style.display = 'none';
    return;
  }

  elements.searchResultsTab.innerHTML = '<div class="search-loading">Buscando...</div>';
  elements.searchResultsTab.style.display = 'block';

  searchTimeoutTab = setTimeout(() => searchArtistsForTab(query), 300);
}

async function searchArtistsForTab(query) {
  try {
    const response = await fetch(`/api/search/artists?q=${encodeURIComponent(query)}`);
    const data = await response.json();

    if (data.artists.length === 0) {
      elements.searchResultsTab.innerHTML = '<div class="search-empty">No se encontraron artistas</div>';
      return;
    }

    elements.searchResultsTab.innerHTML = data.artists
      .map(artist => `
        <div class="search-result-item" data-id="${artist.id}" data-name="${escapeHtml(artist.name)}">
          <div class="search-result-name">${escapeHtml(artist.name)}</div>
          ${artist.disambiguation || artist.country
          ? `<div class="search-result-info">${escapeHtml(artist.disambiguation || '')} ${artist.country ? `(${artist.country})` : ''}</div>`
          : ''
        }
        </div>
      `)
      .join('');

    // Event listeners para resultados
    elements.searchResultsTab.querySelectorAll('.search-result-item').forEach(item => {
      item.addEventListener('click', async () => {
        await addArtist(item.dataset.name, item.dataset.id);
        elements.artistSearchTab.value = '';
        elements.searchResultsTab.style.display = 'none';
        // Recargar lista de artistas con tours
        loadArtistsTours();
      });
    });
  } catch (err) {
    console.error('Error searching artists:', err);
    elements.searchResultsTab.innerHTML = '<div class="search-empty">Error al buscar</div>';
  }
}

async function loadArtistsTours() {
  // Usar artistas del usuario o demo
  const artists = isDemo ? demoArtistNames : myArtists.map(a => a.artist_name);

  if (artists.length === 0) {
    elements.artistsTours.innerHTML = `
      <div class="artists-empty">
        <div class="artists-empty-icon">🎤</div>
        <p class="artists-empty-title">No tienes artistas guardados</p>
        <p class="artists-empty-text">Busca y agrega artistas para ver sus fechas de gira</p>
      </div>
    `;
    return;
  }

  // Loading global mientras se procesan todos. Antes cada card tenia su loader
  // y los fetch iban uno por uno (la latencia se sumaba); ahora salen todos
  // juntos y se muestra la lista de una vez, ya agrupada.
  elements.artistsTours.innerHTML = `
    <div class="tour-dates-loading">
      <div class="mini-loader"></div>
      <span>Buscando fechas de gira en ${getRegionDisplayName(currentRegion)}...</span>
    </div>
  `;

  // Fetches en paralelo con render PROGRESIVO: cada respuesta que llega se
  // muestra enseguida re-renderizando la lista, sin esperar al mas lento.
  // Con Promise.all a secas la seccion quedaba en "Buscando..." hasta el
  // peor caso, aunque el total fuera mas corto que el loop secuencial viejo.
  // Cada fetch captura su propio error para que un fallo de red no pierda el
  // resto; artistTourData[artista] en null significa fetch fallido (ojo: el
  // endpoint devuelve 200 con apiError:true cuando se cae la API externa,
  // asi que null solo corresponde a red caida).
  // El epoch invalida respuestas de una carga vieja: si se cambia de region
  // mientras hay fetchs en vuelo, lo que llegue tarde no toca datos frescos.
  const epoch = ++toursLoadEpoch;
  artistsToursPending = artists.length;

  await Promise.all(artists.map(async artistName => {
    try {
      const response = await fetch(`/api/artist-events/${encodeURIComponent(artistName)}?region=${currentRegion}`);
      const data = await response.json();
      if (epoch !== toursLoadEpoch) return;
      artistTourData[artistName] = data;
    } catch (err) {
      console.error(`Error loading tour dates for ${artistName}:`, err);
      if (epoch !== toursLoadEpoch) return;
      artistTourData[artistName] = null;
    }

    artistsToursPending--;
    renderArtistsTours();
  }));
}

// Un artista va al grupo On tour si la busqueda encontro algo suyo: fechas en
// la region, festivales del catalogo, o gira en otras regiones. El resto baja
// a "Sin fechas encontradas".
function hasTourContent(data) {
  return Boolean(
    data &&
    ((data.events && data.events.length > 0) ||
     (data.festivalAppearances && data.festivalAppearances.length > 0) ||
     (data.otherRegionsWithEvents && data.otherRegionsWithEvents.length > 0))
  );
}

// Aplica el filtro de pais activo a los datos de un artista antes de agrupar
// y renderizar. Sin esto, en Latam con pais "Argentina" se mostraban fechas
// de toda la region: los festivalAppearances traen el codigo ISO (igual que
// festivals.country), mientras que los events traen el nombre del venue
// formato Bandsintown, asi que se compara contra todas las formas conocidas.
function applyCountryFilter(data) {
  if (!currentCountry || !data) return data;

  const wanted = [currentCountry, getCountryName(currentCountry), (COUNTRY_INFO[currentCountry] || {}).name]
    .filter(Boolean)
    .map(s => s.toLowerCase());
  const isKept = country => wanted.includes((country || '').toLowerCase());

  return {
    ...data,
    events: (data.events || []).filter(e => isKept(e.country)),
    festivalAppearances: (data.festivalAppearances || []).filter(f => isKept(f.country)),
  };
}

function renderArtistsTours() {
  const names = Object.keys(artistTourData);
  if (names.length === 0) return;

  // Datos ya filtrados por el pais seleccionado: el grupo en el que cae
  // el artista depende de si quedo algo despues del filtro, no del dato crudo.
  const filteredData = {};
  for (const name of names) {
    filteredData[name] = applyCountryFilter(artistTourData[name]);
  }

  const alphabetical = (a, b) => a.toLowerCase().localeCompare(b.toLowerCase());
  const onTour = names.filter(name => hasTourContent(filteredData[name])).sort(alphabetical);
  const noDates = names.filter(name => !hasTourContent(filteredData[name])).sort(alphabetical);

  // Todavia no llego ningun dato de verdad (pendientes con datos crudos
  // filtrados a vacio o fetchs en vuelo): dejar el loader global como esta.
  if (onTour.length === 0 && noDates.length === 0) return;

  let html = '';

  if (onTour.length > 0) {
    html += `<p class="artists-group-title">On tour</p>`;
    html += onTour.map(artistName => buildTourCard(artistName, filteredData[artistName])).join('');
  }

  if (noDates.length > 0) {
    html += `
      <p class="artists-group-title">Sin fechas encontradas</p>
      <div class="artists-no-dates-list">
        ${noDates.map(artistName => `
          <div class="no-dates-item" data-artist="${escapeHtml(artistName)}">
            <a href="${googleTourUrl(artistName)}"
               target="_blank" rel="noopener" class="no-dates-name" title="Buscar tour">
              ${escapeHtml(artistName)}
            </a>
          </div>
        `).join('')}
      </div>
    `;
  }

  // Pie de carga: mientras hay fetchs en vuelo aviso cuantos artistas faltan,
  // en vez de regresar al loader global que tapa lo que ya se ve.
  if (artistsToursPending > 0) {
    html += `
      <div class="tour-dates-loading">
        <div class="mini-loader"></div>
        <span>Cargando ${artistsToursPending} artistas mas...</span>
      </div>
    `;
  }

  elements.artistsTours.innerHTML = html;

  // Toggle expandir/contraer en las cards On tour. El estado queda por artista
  // durante la sesion: sobrevive a re-renders por cambio de idioma.
  elements.artistsTours.querySelectorAll('.artist-tour-toggle').forEach(btn => {
    btn.addEventListener('click', () => {
      const card = btn.closest('.artist-tour-card');
      if (!card) return;

      const collapsed = !card.classList.contains('is-collapsed');
      card.classList.toggle('is-collapsed', collapsed);
      artistTourCollapsed[card.dataset.artist] = collapsed;
      btn.setAttribute('aria-expanded', String(!collapsed));
      btn.title = collapsed ? 'Expandir fechas' : 'Contraer fechas';
    });
  });
}

function buildTourCard(artistName, data) {
  const collapsed = Boolean(artistTourCollapsed[artistName]);

  return `
    <div class="artist-tour-card ${collapsed ? 'is-collapsed' : ''}" data-artist="${escapeHtml(artistName)}">
      <div class="artist-tour-header">
        <div class="artist-tour-info">
          <button class="artist-tour-toggle" aria-expanded="${String(!collapsed)}"
                  title="${collapsed ? 'Expandir fechas' : 'Contraer fechas'}">
            <span class="artist-tour-toggle-icon">&#9654;</span>
          </button>
          <span class="artist-tour-name">${escapeHtml(artistName)}</span>
        </div>
      </div>
      <div class="artist-tour-content">
        ${buildTourContent(artistName, data)}
      </div>
    </div>
  `;
}

// Contenido de una card a partir de los datos del endpoint. Antes montaba este
// HTML dentro de loadArtistTourDates() card por card; se separa para que el
// render de grupos (y su re-render al cambiar idioma/region) reutilice la
// misma logica.
function buildTourContent(artistName, data) {
  const regionName = getRegionDisplayName(currentRegion);

  // data null: el fetch de red fallo. El endpoint en si responde 200 con
  // apiError:true cuando se cae la API externa, asi que null es solo red caida.
  if (!data) {
    return `
      <div class="no-tour-dates">
        <span class="no-tour-dates-icon">⚠️</span>
        <div class="no-tour-dates-text">
          <span>No se pudieron cargar las fechas</span>
          <a href="${googleTourUrl(artistName)}" target="_blank" rel="noopener" class="search-tour-link">
            Buscar tour →
          </a>
        </div>
      </div>
    `;
  }

  let html = '';

  // Mostrar tour dates si hay
  if (data.events && data.events.length > 0) {
    html += `
      <p class="tour-dates-title">Próximos conciertos en ${regionName}</p>
      <div class="tour-dates-list">
        ${data.events.slice(0, 5).map(event => `
          <div class="tour-date-item">
            <span class="tour-date-date">${formatTourDate(event.date)}</span>
            <div class="tour-date-venue">
              <div class="tour-date-venue-name">${escapeHtml(event.venue)}</div>
              <div class="tour-date-location">
                <span class="flag">${getCountryFlagByName(event.country)}</span>
                ${escapeHtml(event.city)}, ${escapeHtml(event.country)}
              </div>
            </div>
            ${event.url ? `<a href="${event.url}" target="_blank" rel="noopener" class="tour-date-link">Tickets</a>` : ''}
          </div>
        `).join('')}
      </div>
      ${data.events.length > 5 ? `
        <a href="${data.bandsintownUrl || `https://www.bandsintown.com/a/${encodeURIComponent(artistName)}`}" target="_blank" rel="noopener" class="tour-dates-view-all">
          Ver los ${data.events.length} conciertos →
        </a>
      ` : ''}
    `;
  }

  // Mostrar festivales si hay. Ya sin el anio: el catalogo mezcla
  // ediciones de 2026 y 2027 y a fin de anio el "2026" fijo era enganoso.
  if (data.festivalAppearances && data.festivalAppearances.length > 0) {
    html += `
      <div class="festival-appearances ${data.events?.length > 0 ? 'has-tours' : ''}">
        <p class="tour-dates-title">🎪 En festivales</p>
        <div class="festival-appearances-list">
          ${data.festivalAppearances.map(fest => `
            <a href="${fest.website}" target="_blank" rel="noopener" class="festival-appearance-item">
              <span class="festival-appearance-name">${escapeHtml(fest.name)}</span>
              <span class="festival-appearance-info">${escapeHtml(fest.dates)} • ${escapeHtml(fest.location)}</span>
            </a>
          `).join('')}
        </div>
      </div>
    `;
  }

  // Si no hay nada en la región seleccionada
  if (!html) {
    // Ver si tiene tours en otras regiones
    const otherRegionsHtml = data.otherRegionsWithEvents && data.otherRegionsWithEvents.length > 0
      ? `<div class="other-regions-info">
          🌍 En tour por: ${data.otherRegionsWithEvents.map(r => getRegionDisplayName(r)).join(', ')}
         </div>`
      : '';

    html = `
      <div class="no-tour-dates">
        <span class="no-tour-dates-icon">📅</span>
        <div class="no-tour-dates-text">
          <span>Sin fechas encontradas en ${regionName}</span>
          ${otherRegionsHtml}
          <a href="${googleTourUrl(artistName)}" target="_blank" rel="noopener" class="search-tour-link">
            Buscar tour →
          </a>
        </div>
      </div>
    `;
  }

  return html;
}

// Busqueda de tour en Google, ya sin el anio: "Dua Lipa tour", no
// "Dua Lipa tour 2026". Si hay fechas nuevas, la propia busqueda las muestra.
function googleTourUrl(artistName) {
  return `https://www.google.com/search?q=${encodeURIComponent(artistName + ' tour')}`;
}

// Lista de artistas demo para tour dates
const demoArtistNames = [
  'Charli XCX', 'Dua Lipa', 'Fred Again..', 'Bicep', 'The 1975',
  'Arctic Monkeys', 'Tame Impala', 'Disclosure', 'Fontaines D.C.', 'Jamie xx'
];

function formatTourDate(dateString) {
  const date = new Date(dateString);
  const options = { day: 'numeric', month: 'short' };
  return date.toLocaleDateString('es-ES', options);
}

function getCountryFlagByName(countryName) {
  const flags = {
    'Germany': '🇩🇪', 'France': '🇫🇷', 'Spain': '🇪🇸', 'Italy': '🇮🇹',
    'Netherlands': '🇳🇱', 'Belgium': '🇧🇪', 'Portugal': '🇵🇹',
    'United Kingdom': '🇬🇧', 'Ireland': '🇮🇪', 'Denmark': '🇩🇰',
    'Sweden': '🇸🇪', 'Norway': '🇳🇴', 'Finland': '🇫🇮', 'Poland': '🇵🇱',
    'Austria': '🇦🇹', 'Switzerland': '🇨🇭', 'Czech Republic': '🇨🇿',
    'Czechia': '🇨🇿', 'Hungary': '🇭🇺', 'Croatia': '🇭🇷', 'Serbia': '🇷🇸',
    'Greece': '🇬🇷', 'Romania': '🇷🇴', 'Bulgaria': '🇧🇬',
    'Slovakia': '🇸🇰', 'Slovenia': '🇸🇮', 'Estonia': '🇪🇪',
    'Latvia': '🇱🇻', 'Lithuania': '🇱🇹', 'Luxembourg': '🇱🇺',
    'Iceland': '🇮🇸', 'Turkey': '🇹🇷', 'Ukraine': '🇺🇦', 'Russia': '🇷🇺',
  };
  return flags[countryName] || '🌍';
}

// ==========================================
// Spotify
// ==========================================

function spotifyErrorToTranslationKey(code) {
  const errors = {
    not_configured: 'notConfigured',
    authorization_denied: 'authorizationDenied',
    state_mismatch: 'stateMismatch',
    connection_failed: 'connectionFailed',
  };
  return `preferences.spotify.${errors[code] || 'connectionFailed'}`;
}

function showSpotifyFeedback(key) {
  if (!elements.spotifyFeedback) return;
  elements.spotifyFeedback.dataset.translationKey = key;
  elements.spotifyFeedback.textContent = t(key);
}

function setSpotifyConnectionState(connected) {
  elements.spotifyConnectBtn.style.display = connected ? 'none' : '';
  elements.spotifyImportBtn.style.display = connected ? '' : 'none';
  elements.spotifyDisconnectBtn.style.display = connected ? '' : 'none';
  // Sin conexión no hay sugerencias que mostrar, así que el toggle tampoco.
  if (!connected) showSpotifySuggestionsToggle(false);
  showSpotifyFeedback(connected
    ? 'preferences.spotify.connected'
    : 'preferences.spotify.notConnected');
}

// El toggle solo aparece cuando hay artistas cargados: sin lista no hay nada que
// contraer. El estado vive en data-expanded para que el cambio de idioma pueda
// reescribir el texto sin preguntarle nada más al DOM.
function setSpotifySuggestionsExpanded(expanded) {
  const btn = elements.spotifyToggleBtn;
  if (!btn) return;
  btn.dataset.expanded = expanded ? 'true' : 'false';
  btn.textContent = t(expanded ? 'preferences.spotify.hideArtists' : 'preferences.spotify.showArtists');
  btn.setAttribute('aria-expanded', String(expanded));
  if (elements.spotifySuggestions) elements.spotifySuggestions.style.display = expanded ? '' : 'none';
}

function showSpotifySuggestionsToggle(show) {
  if (!elements.spotifyToggleBtn) return;
  elements.spotifyToggleBtn.style.display = show ? '' : 'none';
  // Al ocultar el toggle (loading, error, vacío o desconectado) la lista vuelve
  // a mostrarse: si no, quedaría oculta sin forma de abrirla de nuevo.
  if (!show && elements.spotifySuggestions) elements.spotifySuggestions.style.display = '';
}

function toggleSpotifySuggestions() {
  const expanded = elements.spotifyToggleBtn?.dataset.expanded !== 'false';
  setSpotifySuggestionsExpanded(!expanded);
}

async function loadSpotifyTopArtists() {
  elements.spotifyImportBtn.disabled = true;
  showSpotifySuggestionsToggle(false);
  elements.spotifySuggestions.innerHTML = `
    <div class="lastfm-loading"><div class="mini-loader"></div><span>${escapeHtml(t('common.loading'))}</span></div>
  `;

  try {
    const response = await fetch('/api/spotify/top-artists', { credentials: 'include' });
    const data = await response.json();
    if (!response.ok) {
      if (response.status === 403) throw new Error(t('preferences.spotify.allowlistError'));
      if (response.status === 429) throw new Error(t('preferences.spotify.rateLimitError'));
      if (response.status === 401) throw new Error(t('preferences.spotify.reconnectError'));
      throw new Error(data.error || t('preferences.spotify.importFailed'));
    }

    renderSpotifySuggestions(data.artists || []);
    showSpotifyFeedback('preferences.spotify.connected');
  } catch (err) {
    console.error('Error cargando artistas de Spotify:', err.message);
    elements.spotifySuggestions.innerHTML = '';
    showSpotifySuggestionsToggle(false);
    if (elements.spotifyFeedback) {
      elements.spotifyFeedback.textContent = err.message;
      delete elements.spotifyFeedback.dataset.translationKey;
    }
  } finally {
    elements.spotifyImportBtn.disabled = false;
  }
}

function renderSpotifySuggestions(artists) {
  if (artists.length === 0) {
    elements.spotifySuggestions.innerHTML = `<div class="lastfm-empty"><span>${escapeHtml(t('preferences.spotify.noArtists'))}</span></div>`;
    showSpotifySuggestionsToggle(false);
    return;
  }

  const myArtistNames = new Set(myArtists.map(artist => artist.artist_name.toLowerCase()));
  elements.spotifySuggestions.innerHTML = artists.map(artist => {
    const alreadyAdded = myArtistNames.has(artist.name.toLowerCase());
    return `
      <div class="suggestion-tag ${alreadyAdded ? 'already-added' : ''}"
           data-name="${escapeHtml(artist.name)}" ${alreadyAdded ? '' : 'role="button" tabindex="0"'}>
        ${alreadyAdded ? '✓' : '+'}
        ${artist.image ? `<img class="suggestion-artist-image" src="${escapeHtml(artist.image)}" alt="" onerror="this.style.display='none'">` : ''}
        <span class="suggestion-name">${escapeHtml(artist.name)}</span>
      </div>
    `;
  }).join('');

  elements.spotifySuggestions.querySelectorAll('.suggestion-tag:not(.already-added)').forEach(tag => {
    tag.addEventListener('click', () => addSpotifySuggestionToFavorites(tag));
    tag.addEventListener('keypress', event => {
      if (event.key === 'Enter' || event.key === ' ') addSpotifySuggestionToFavorites(tag);
    });
  });

  setSpotifySuggestionsExpanded(true);
  showSpotifySuggestionsToggle(true);
}

async function addSpotifySuggestionToFavorites(tag) {
  const artistName = tag.dataset.name;
  if (!artistName || myArtists.some(artist => artist.artist_name.toLowerCase() === artistName.toLowerCase())) return;

  try {
    const response = await fetch('/api/user/artists', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ artistName }),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || t('preferences.spotify.addFailed'));

    myArtists.push(data.artist);
    renderMyArtists();
    tag.classList.add('already-added');
    tag.removeAttribute('role');
    tag.removeAttribute('tabindex');
    if (tag.firstChild?.nodeType === Node.TEXT_NODE) tag.firstChild.textContent = '✓';
  } catch (err) {
    console.error('Error agregando artista de Spotify:', err.message);
    if (elements.spotifyFeedback) {
      elements.spotifyFeedback.textContent = err.message;
      delete elements.spotifyFeedback.dataset.translationKey;
    }
  }
}

async function disconnectSpotify() {
  try {
    const response = await fetch('/api/spotify/connection', {
      method: 'DELETE',
      credentials: 'include',
    });
    if (!response.ok) throw new Error(t('preferences.spotify.disconnectFailed'));
    elements.spotifySuggestions.innerHTML = '';
    showSpotifySuggestionsToggle(false);
    setSpotifyConnectionState(false);
  } catch (err) {
    if (elements.spotifyFeedback) {
      elements.spotifyFeedback.textContent = err.message;
      delete elements.spotifyFeedback.dataset.translationKey;
    }
  }
}

// ==========================================
// Last.fm Sugerencias
// ==========================================

async function loadLastfmSuggestions() {
  const username = elements.lastfmUsername?.value.trim();

  if (!username) {
    elements.lastfmSuggestions.innerHTML = `
      <div class="lastfm-error">
        <span>Ingresa tu usuario de Last.fm</span>
      </div>
    `;
    return;
  }

  // Mostrar loading
  elements.lastfmSuggestions.innerHTML = `
    <div class="lastfm-loading">
      <div class="mini-loader"></div>
      <span>Cargando artistas de ${escapeHtml(username)}...</span>
    </div>
  `;

  try {
    const response = await fetch(`/api/lastfm/top-artists?user=${encodeURIComponent(username)}`);
    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.error || 'Error al cargar artistas');
    }

    renderLastfmSuggestions(data.artists);

    // Guardar el username de Last.fm en la base de datos (si el usuario está logueado)
    if (currentUser && !isDemo) {
      fetch('/api/user/lastfm-username', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ username })
      }).catch(err => console.log('No se pudo guardar el username de Last.fm:', err));
    }
  } catch (err) {
    console.error('Error loading Last.fm suggestions:', err);
    elements.lastfmSuggestions.innerHTML = `
      <div class="lastfm-error">
        <span>${escapeHtml(err.message)}</span>
      </div>
    `;
  }
}

function renderLastfmSuggestions(artists) {
  if (!artists || artists.length === 0) {
    elements.lastfmSuggestions.innerHTML = `
      <div class="lastfm-empty">
        <span>No se encontraron artistas. Escucha más música en Spotify para que Last.fm aprenda tus gustos.</span>
      </div>
    `;
    return;
  }

  // Filtrar artistas que ya están en favoritos
  const myArtistNames = myArtists.map(a => a.artist_name.toLowerCase());

  const html = artists.map(artist => {
    const isAlreadyAdded = myArtistNames.includes(artist.name.toLowerCase());
    const playcountText = artist.playcount > 0
      ? `${artist.playcount.toLocaleString()} reproducciones`
      : '';

    return `
      <div class="suggestion-tag ${isAlreadyAdded ? 'already-added' : ''}"
           data-name="${escapeHtml(artist.name)}"
           ${isAlreadyAdded ? '' : 'role="button" tabindex="0"'}>
        ${isAlreadyAdded ? '✓' : '+'}
        <span class="suggestion-name">${escapeHtml(artist.name)}</span>
        ${playcountText ? `<span class="suggestion-playcount">${playcountText}</span>` : ''}
      </div>
    `;
  }).join('');

  elements.lastfmSuggestions.innerHTML = html;

  // Event listeners para agregar artistas
  elements.lastfmSuggestions.querySelectorAll('.suggestion-tag:not(.already-added)').forEach(tag => {
    tag.addEventListener('click', () => addLastfmSuggestionToFavorites(tag.dataset.name));
    tag.addEventListener('keypress', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        addLastfmSuggestionToFavorites(tag.dataset.name);
      }
    });
  });
}

async function addLastfmSuggestionToFavorites(artistName) {
  // Verificar si ya existe
  if (myArtists.some(a => a.artist_name.toLowerCase() === artistName.toLowerCase())) {
    return;
  }

  try {
    const response = await fetch('/api/user/artists', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ artistName }),
    });

    if (response.ok) {
      const data = await response.json();
      myArtists.push(data.artist);
      renderMyArtists();

      // Actualizar la lista de sugerencias para marcar el artista como agregado
      const suggestionTag = elements.lastfmSuggestions.querySelector(`[data-name="${artistName}"]`);
      if (suggestionTag) {
        suggestionTag.classList.add('already-added');
        suggestionTag.removeAttribute('role');
        suggestionTag.removeAttribute('tabindex');
        const plusSign = suggestionTag.childNodes[0];
        if (plusSign && plusSign.nodeType === Node.TEXT_NODE) {
          plusSign.textContent = '✓';
        }
      }
    }
  } catch (err) {
    console.error('Error adding Last.fm suggestion:', err);
  }
}

// ==========================================
// Utilidades
// ==========================================

function showError(message) {
  elements.errorMessage.textContent = message;
  showSection('error');
}

function getErrorMessage(error) {
  // Usar traducciones si i18n esta disponible
  if (window.t) {
    const key = `errors.${error}`;
    const translated = t(key);
    if (translated !== key) {
      return translated;
    }
    return t('errors.generic');
  }
  // Fallback sin i18n
  const messages = {
    'access_denied': 'Acceso denegado. Necesitas autorizar la aplicacion.',
    'auth_failed': 'Error de autenticacion. Intentalo de nuevo.',
    'token_error': 'Error de autenticacion. Intentalo de nuevo.',
  };
  return messages[error] || 'Ocurrio un error inesperado.';
}

function getCountryFlag(countryCode) {
  const flags = {
    'ES': '🇪🇸', 'BE': '🇧🇪', 'DE': '🇩🇪', 'GB': '🇬🇧',
    'HU': '🇭🇺', 'RS': '🇷🇸', 'DK': '🇩🇰', 'NL': '🇳🇱',
    'PT': '🇵🇹', 'FI': '🇫🇮', 'PL': '🇵🇱', 'HR': '🇭🇷',
    'FR': '🇫🇷', 'US': '🇺🇸', 'AR': '🇦🇷', 'BR': '🇧🇷',
    'CL': '🇨🇱', 'CO': '🇨🇴', 'MX': '🇲🇽',
  };
  return flags[countryCode] || '🌍';
}

function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}

// ==========================================
// Manejo de cambio de idioma
// ==========================================

function handleLanguageChange(event) {
  console.log('Language changed to:', event.detail.lang);

  const spotifyTranslationKey = elements.spotifyFeedback?.dataset.translationKey;
  if (spotifyTranslationKey) elements.spotifyFeedback.textContent = t(spotifyTranslationKey);

  // El texto del toggle de Spotify es dinámico (Ocultar/Mostrar artistas).
  if (elements.spotifyToggleBtn && elements.spotifyToggleBtn.style.display !== 'none') {
    const expanded = elements.spotifyToggleBtn.dataset.expanded !== 'false';
    elements.spotifyToggleBtn.textContent = t(expanded ? 'preferences.spotify.hideArtists' : 'preferences.spotify.showArtists');
  }

  const demoBadge = document.querySelector('.demo-badge');
  if (demoBadge) demoBadge.textContent = t('results.demoBadge');

  // Re-renderizar contenido dinamico que no tiene data-i18n
  // (porque se genera desde JavaScript)

  // Si hay festivales cargados, re-renderizar
  if (festivalsData.length > 0) {
    renderFestivals(festivalsData);
    renderFestivalsTable(festivalsData);
  }

  // Re-renderizar tours de artistas si existen
  if (Object.keys(artistTourData).length > 0) {
    renderArtistsTours();
  }

  // Re-renderizar artistas del usuario
  if (myArtists.length > 0) {
    renderMyArtists();
    renderArtistsList();
  }

  // Re-renderizar generos
  if (myGenres.length > 0) {
    renderMyGenres();
  }

  // Re-renderizar festivales favoritos
  if (myFavoriteFestivals.length > 0) {
    renderMyFestivals();
  }
}


// Función para normalizar strings (quitar acentos, etc)
function normalizeString(str) {
  if (!str) return '';
  return str.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
}

// Bloque "Entradas" de la ficha del festival.
//
// `festival.tickets` viene de `festivals.tickets_status` (migración 023) y solo
// existe cuando el admin aprobó una propuesta del radar o lo cargó a mano. Si no
// hay dato, no se renderiza nada: mejor no decir nada que inventar "consultar
// disponibilidad".
function renderFestivalTickets(festival) {
  const tickets = festival && festival.tickets;
  if (!tickets || !tickets.status) return '';

  const label = {
    on_sale: t('festival.ticketsOnSale'),
    presale: t('festival.ticketsPresale'),
    sold_out: t('festival.ticketsSoldOut'),
    coming_soon: t('festival.ticketsComingSoon')
  }[tickets.status];
  if (!label) return '';

  // El link a la venta solo tiene sentido cuando se puede comprar; en "agotadas"
  // o "próximamente" manda al sitio oficial sin prometer nada.
  const canBuy = tickets.status === 'on_sale' || tickets.status === 'presale';
  const buyLink = festival.website
    ? `<a class="festival-tickets-link" href="/go/entradas/${encodeURIComponent(festival.id)}" target="_blank" rel="noopener noreferrer">
         ${escapeHtml(canBuy ? t('festival.buyTickets') : t('festival.website'))} ↗
       </a>`
    : '';

  const updated = tickets.updatedAt
    ? `<span class="festival-tickets-source">${escapeHtml(t('festival.ticketsFrom'))} · ${formatShortDate(tickets.updatedAt)}</span>`
    : '';

  return `
    <div class="info-block info-block-tickets">
      <h4>${escapeHtml(t('festival.tickets'))}</h4>
      <span class="ticket-status ticket-status-${escapeHtml(tickets.status)}">${escapeHtml(label)}</span>
      ${buyLink}
      ${updated}
    </div>
  `;
}

// Fecha corta (DD/MM/YYYY) para metadatos. `updatedAt` viene del backend como
// ISO de Postgres; si no parsea, se omite en vez de mostrar "Invalid Date".
function formatShortDate(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString('es-ES', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

// Métrica liviana desde el cliente. Usa sendBeacon (no retrasa la navegación)
// y cae a fetch keepalive si el navegador no lo soporta. No bloquea ni muestra
// errores: la métrica es un extra y el usuario no tiene que enterarse.
function trackFestivalEvent(festivalId, event) {
  if (!festivalId || !event) return;
  const payload = JSON.stringify({ festivalId, event });
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
      const blob = new Blob([payload], { type: 'application/json' });
      if (navigator.sendBeacon('/api/festival-events', blob)) return;
    }
  } catch (err) {
    // Seguir con fetch como fallback.
  }
  try {
    fetch('/api/festival-events', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: payload,
      keepalive: true
    }).catch(() => {});
  } catch (err) {
    // Sin red o sin fetch: no afecta la navegación.
  }
}

async function showFestivalDetail(festivalId) {
  const festival = festivalsData.find(f => f.id === festivalId);
  if (!festival) return;

  trackFestivalEvent(festival.id, 'festival_view');

  const statusConfig = {
    'confirmed': { label: t('festival.confirmed'), class: 'confirmed' },
    'partial': { label: t('festival.partial'), class: 'partial' },
    'unannounced': { label: t('festival.unannounced'), class: 'unannounced' },
    'hiatus': { label: t('festival.hiatus'), class: 'hiatus' }
  };

  const status = statusConfig[festival.lineupStatus] || statusConfig['unannounced'];
  const matchPercentage = festival.matchPercentage || 0;

  // Entradas: `festival.tickets` solo existe si el admin aprobó una propuesta
  // del radar o lo cargó a mano (migración 023). Nunca sale de un dato sin
  // revisar.
  const ticketsBlock = renderFestivalTickets(festival);

  // Tamaño del flyer: null = CSS por defecto; 0 = oculto; 1-100 = max-width %.
  const flyerWidth = Number.isFinite(Number(festival.flyerWidth)) ? Number(festival.flyerWidth) : null;
  const showFlyer = Boolean(festival.flyer) && flyerWidth !== 0;
  const flyerStyle = flyerWidth !== null ? ` style="max-width: ${flyerWidth}%"` : '';

  elements.festivalDetailContent.innerHTML = `
    <div class="festival-hero-simple">
      <div class="festival-main-info">
        <h1>${escapeHtml(festival.name)}</h1>
        <p class="festival-location-date">
          <span>${getCountryFlag(festival.country)}</span> ${escapeHtml(festival.location)} | ${escapeHtml(festival.dates)}
        </p>
        <div class="festival-links">
          ${festival.website ? `
          <a href="/go/sitio/${encodeURIComponent(festival.id)}" target="_blank" rel="noopener noreferrer" class="festival-link-text">
            ${escapeHtml(t('festival.officialSite'))} ↗
          </a>` : ''}
          ${festival.instagram ? `
          <a href="${escapeHtml(festival.instagram)}" target="_blank" rel="noopener noreferrer" class="festival-link-icon" title="Instagram del festival">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <rect x="2" y="2" width="20" height="20" rx="5" ry="5"></rect>
              <path d="M16 11.37A4 4 0 1 1 12.63 8 4 4 0 0 1 16 11.37z"></path>
              <line x1="17.5" y1="6.5" x2="17.51" y2="6.5"></line>
            </svg>
          </a>` : ''}
        </div>
      </div>
      <div class="festival-match-badge">
        ${matchPercentage}% Match
      </div>
    </div>

    <div class="detail-body">
      <div class="lineup-section">
        <div class="lineup-header">
          <h3>${t('festival.lineup')}</h3>
          <span class="lineup-status ${status.class}">${status.label}</span>
        </div>
        ${festival.lineup && festival.lineup.length > 0 ? `
          <div class="lineup-grid">
            ${festival.lineup.map(artist => {
    const isMatched = myArtists.some(a => normalizeString(a.artist_name) === normalizeString(artist));
    return `<span class="lineup-artist ${isMatched ? 'matched' : ''}">${escapeHtml(artist)}</span>`;
  }).join('')}
          </div>
        ` : `
          <p class="no-lineup">${t('festival.noLineup')}</p>
        `}
      </div>

      <div class="info-sidebar">
        ${festival.city ? `
        <div class="info-block">
          <h4>${t('editFestival.city')}</h4>
          <p>${escapeHtml(festival.city)}</p>
        </div>
        ` : ''}
        ${ticketsBlock}
      </div>
    </div>

    ${showFlyer ? `
      <div class="festival-footer-flyer">
        <h4>${t('festival.flyer')}</h4>
        <a href="${escapeHtml(festival.flyer)}" target="_blank" rel="noopener noreferrer">
          <img class="festival-full-flyer" src="${escapeHtml(festival.flyer)}"${flyerStyle}
            alt="${escapeHtml(festival.name)} — ${t('festival.flyer')}" loading="lazy"
            onerror="this.closest('.festival-footer-flyer').style.display='none'">
        </a>
      </div>` : ''}
  `;

  showSection('festival-detail');
  window.scrollTo(0, 0);
}

// Escuchar clics en links de detalle (usando delegación)
document.addEventListener('click', e => {
  const detailLink = e.target.closest('.festival-detail-link');
  if (detailLink) {
    e.preventDefault();
    const id = detailLink.dataset.festivalId;
    navigateTo('/festival/' + id);
  }
});
