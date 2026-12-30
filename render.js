/**
 * Renderer for the ANOMALI0x00 portfolio.
 * - Source of truth: portfolio-data.json (hydrated safely into the DOM, without innerHTML).
 * - The equivalent static HTML acts as a fallback if fetch fails (file://, no JS, network error).
 * - Projects: fixed featured entries from the JSON + public GitHub repositories cached for 10 min.
 * - No external dependencies: missing data renders a fallback text, never null/undefined.
 * - `porCompletar` is internal metadata: it is never read or rendered.
 */

const DATA_URL = './portfolio-data.json';
const FALLBACK_TEXT = 'To be defined';

const GITHUB_API_URL =
  'https://api.github.com/users/ANOMALI0x00/repos?sort=updated&per_page=12';
const GITHUB_CACHE_KEY = 'anomali0x00:github-repos:v1';
const GITHUB_CACHE_TTL_MS = 10 * 60 * 1000;
const GITHUB_EXCLUDED = new Set(['anomali0x00.github.io', 'startbackpatch']);

/** In-memory state for the content loaded from portfolio-data.json */
const state = {
  data: null,
  pinned: [],
  github: [],
  activeFilter: 'all',
  githubStatus: 'idle',
};

/* ==========================================================================
   0. SAFE DOM UTILITIES
   ========================================================================== */
function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function slugify(value) {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function repoKey(value) {
  return String(value ?? '').trim().toLowerCase();
}

function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim() !== '';
}

function nonEmptyArray(value) {
  return Array.isArray(value) ? value.filter(isNonEmptyString) : [];
}

/** Returns the trimmed text or a visible fallback if the value is missing or empty. */
function textOr(value, fallback = FALLBACK_TEXT) {
  return isNonEmptyString(value) ? value.trim() : fallback;
}

/** Only allows http(s), mailto, and same-site anchors/relative paths. */
function safeUrl(value) {
  if (!isNonEmptyString(value)) return null;
  const raw = value.trim();
  if (raw.startsWith('#')) return raw;
  try {
    const parsed = new URL(raw, window.location.href);
    if (['http:', 'https:', 'mailto:'].includes(parsed.protocol)) return parsed.href;
  } catch {
    /* invalid URL */
  }
  return null;
}

function normalizeLinks(list) {
  if (!Array.isArray(list)) return [];
  return list
    .map((item) => {
      if (typeof item === 'string') {
        const url = safeUrl(item);
        return url ? { label: item, url } : null;
      }
      if (!item || typeof item !== 'object') return null;
      const url = safeUrl(item.url ?? item.href);
      const label = isNonEmptyString(item.label) ? item.label.trim() : url;
      return url && label ? { label, url } : null;
    })
    .filter(Boolean);
}

function getEmail() {
  return isNonEmptyString(state.data?.contacto?.email) ? state.data.contacto.email.trim() : '';
}

/* ==========================================================================
   1. SCROLL REVEAL (fade + smooth movement)
   ========================================================================== */
function prefersReducedMotion() {
  return Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
}

const revealState = { observer: null, reduce: false };

function unobserveReveal(nodes) {
  if (!revealState.observer) return;
  Array.from(nodes).forEach((node) => revealState.observer.unobserve(node));
}

function observeReveal(nodes) {
  if (revealState.reduce || !('IntersectionObserver' in window)) return;
  const list = Array.from(nodes).filter((node) => node && !node.classList.contains('reveal'));
  if (!list.length) return;

  if (!revealState.observer) {
    revealState.observer = new IntersectionObserver(
      (entries, observer) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          entry.target.classList.add('is-visible');
          observer.unobserve(entry.target);
        });
      },
      { threshold: 0.12, rootMargin: '0px 0px -6% 0px' }
    );
  }

  list.forEach((node, index) => {
    node.classList.add('reveal');
    node.style.setProperty('--reveal-delay', `${Math.min(index, 5) * 55}ms`);
    revealState.observer.observe(node);
  });
}

export function initScrollReveal() {
  revealState.reduce = prefersReducedMotion();
  if (revealState.reduce) return;
  observeReveal(
    document.querySelectorAll(
      '.section-header, .about-card, .stack-panel, .timeline-item, .project-card, .contact-info > *'
    )
  );
}

/* ==========================================================================
   2. CONTENT HYDRATION FROM portfolio-data.json
   ========================================================================== */
function applyMeta(data) {
  const meta = data.meta;
  if (meta) {
    if (isNonEmptyString(meta.titulo)) document.title = meta.titulo;
    const description = document.querySelector('meta[name="description"]');
    if (description && isNonEmptyString(meta.descripcion)) {
      description.setAttribute('content', meta.descripcion);
    }
  }

  if (isNonEmptyString(data.identidad?.marca)) {
    const brand = data.identidad.marca;
    const brandName = document.getElementById('brand-name');
    if (brandName) brandName.textContent = brand;
    const printBrand = document.querySelector('.print-only-meta strong');
    if (printBrand) printBrand.textContent = brand;
    const headerBrand = document.querySelector('.site-header .brand');
    if (headerBrand) headerBrand.setAttribute('aria-label', `Home · ${brand}`);
  }
}

function applyHero(data) {
  const hero = data.hero;
  if (!hero) return;

  const kicker = document.getElementById('hero-kicker');
  if (kicker) kicker.textContent = textOr(hero.kicker);

  const title = document.getElementById('hero-title');
  if (title) title.textContent = textOr(hero.titular ?? data.identidad?.marca);

  const subtitle = document.getElementById('hero-subtitle');
  if (subtitle) {
    const subtitleLines = nonEmptyArray(hero.subtitulo);
    const lines = subtitleLines.length ? subtitleLines : [FALLBACK_TEXT];
    subtitle.replaceChildren(...lines.map((line) => el('span', 'hero-subtitle-line', line)));
  }

  const indicators = document.getElementById('hero-indicators');
  if (indicators) {
    const rawList = Array.isArray(hero.indicadores) ? hero.indicadores : [];
    const list = rawList.filter((item) => item && typeof item === 'object');
    const items = list.length ? list : [{ valor: FALLBACK_TEXT, etiqueta: FALLBACK_TEXT }];
    indicators.replaceChildren(
      ...items.map((item) => {
        const card = el('div', 'metric-card');
        card.append(
          el('dt', 'metric-label mono', textOr(item.etiqueta)),
          el('dd', 'metric-value mono', textOr(item.valor))
        );
        return card;
      })
    );
  }

  const avatar = document.getElementById('hero-avatar');
  if (avatar && hero.avatar && typeof hero.avatar === 'object') {
    const src = safeUrl(hero.avatar.src);
    if (src) avatar.src = src;
    if (isNonEmptyString(hero.avatar.alt)) avatar.alt = hero.avatar.alt.trim();
  }
}

function applyAbout(data) {
  const about = data.sobreMi;
  const title = document.getElementById('about-title');
  if (title) title.textContent = textOr(about?.titulo, 'About me');

  const description = document.getElementById('about-description');
  if (description) description.textContent = textOr(about?.texto);

  const focus = document.getElementById('about-focus');
  if (focus) {
    const items = nonEmptyArray(data.identidad?.enfoque);
    const values = items.length ? items : [FALLBACK_TEXT];
    focus.replaceChildren(
      ...values.map((value) => {
        const li = document.createElement('li');
        li.appendChild(el('span', 'about-focus-text', value));
        return li;
      })
    );
  }
}

function applyStack(data) {
  const skills = data.habilidades;
  const grid = document.getElementById('stack-groups');
  if (!grid) return;

  const title = document.getElementById('stack-title');
  if (title) title.textContent = textOr(skills?.titulo, 'Technologies');

  const panels = [];

  // Chip with a name and optional note, same format in every card.
  const appendChip = (list, item) => {
    const name = typeof item === 'string' ? item : textOr(item?.nombre);
    const note = typeof item === 'object' && isNonEmptyString(item?.nota) ? item.nota.trim() : '';
    const li = el('li', 'chip mono');
    if (note) {
      li.append(
        el('span', 'item-name', name),
        document.createTextNode(' '),
        el('span', 'item-note mono', `· ${note}`)
      );
    } else {
      li.textContent = name;
    }
    list.appendChild(li);
  };

  // Operating systems
  const systems = skills?.sistemas;
  const systemsPanel = el('article', 'card stack-panel');
  systemsPanel.appendChild(
    el('h3', 'stack-domain', textOr(systems?.titulo, 'Operating systems'))
  );
  const systemsList = el('ul', 'chip-list');
  const systemItems = Array.isArray(systems?.items) ? systems.items : [];
  if (!systemItems.length) {
    systemsList.appendChild(el('li', 'stack-fallback mono', FALLBACK_TEXT));
  } else {
    systemItems.forEach((item) => appendChip(systemsList, item));
  }
  systemsPanel.appendChild(systemsList);
  panels.push(systemsPanel);

  // Languages grouped by honest proficiency level
  const languages = skills?.lenguajes;
  const languagesPanel = el('article', 'card stack-panel');
  languagesPanel.appendChild(
    el('h3', 'stack-domain', textOr(languages?.titulo, 'Languages'))
  );
  const languageGroups = Array.isArray(languages?.grupos) ? languages.grupos : [];
  if (!languageGroups.length) {
    languagesPanel.appendChild(el('p', 'stack-fallback mono', FALLBACK_TEXT));
  } else {
    languageGroups.forEach((group) => {
      if (!group || typeof group !== 'object') return;
      const box = el('div', 'language-group');
      box.appendChild(el('h4', 'language-group-title mono', textOr(group.nombre)));
      const list = el('ul', 'chip-list');
      const values = nonEmptyArray(group.items);
      (values.length ? values : [FALLBACK_TEXT]).forEach((value) => {
        list.appendChild(el('li', 'chip mono', value));
      });
      box.appendChild(list);
      languagesPanel.appendChild(box);
    });
  }
  panels.push(languagesPanel);

  // Development and areas
  const development = skills?.desarrollo;
  const developmentPanel = el('article', 'card stack-panel');
  developmentPanel.appendChild(
    el('h3', 'stack-domain', textOr(development?.titulo, 'Development'))
  );
  const developmentList = el('ul', 'chip-list');
  const developmentItems = Array.isArray(development?.items) ? development.items : [];
  if (!developmentItems.length) {
    developmentList.appendChild(el('li', 'stack-fallback mono', FALLBACK_TEXT));
  } else {
    developmentItems.forEach((item) => appendChip(developmentList, item));
  }
  developmentPanel.appendChild(developmentList);
  panels.push(developmentPanel);

  grid.replaceChildren(...panels);
}

function applyExperience(data) {
  const list = document.getElementById('experience-list');
  if (!list) return;

  const jobs = Array.isArray(data.experiencia)
    ? data.experiencia.filter((job) => job && typeof job === 'object')
    : [];

  if (!jobs.length) {
    list.replaceChildren(el('li', 'timeline-item card timeline-fallback', FALLBACK_TEXT));
    return;
  }

  const items = jobs.map((job) => {
    const li = el('li', 'timeline-item card');
    const roleText = textOr(job.rol);

    // Organization and period on a single line: "ANOMALI-SERVER · ongoing".
    const orgRaw = isNonEmptyString(job.organizacion) ? job.organizacion.trim() : '';
    const periodRaw = isNonEmptyString(job.periodo) ? job.periodo.trim() : '';
    const meta = el('p', 'timeline-meta');
    if (orgRaw && periodRaw) {
      meta.append(
        el('span', 'timeline-company', orgRaw),
        document.createTextNode(' · '),
        el('span', 'timeline-period mono', periodRaw.toLocaleLowerCase('en'))
      );
    } else {
      meta.appendChild(el('span', 'timeline-period mono', orgRaw || periodRaw || FALLBACK_TEXT));
    }
    li.appendChild(meta);

    li.appendChild(el('h3', 'timeline-role', roleText));

    const bullets = nonEmptyArray(job.bullets);
    const bulletList = el('ul', 'timeline-achievements');
    (bullets.length ? bullets : [FALLBACK_TEXT]).forEach((bullet) =>
      bulletList.appendChild(el('li', '', bullet))
    );
    li.appendChild(bulletList);

    const stack = nonEmptyArray(job.stack);
    if (stack.length) {
      const chipList = el('ul', 'chip-list');
      chipList.setAttribute('aria-label', `Stack: ${roleText}`);
      stack.forEach((tech) => chipList.appendChild(el('li', 'chip mono', tech)));
      li.appendChild(chipList);
    }

    return li;
  });

  list.replaceChildren(...items);
}

/* ==========================================================================
   3. PROJECTS: FEATURED + PUBLIC GITHUB REPOSITORIES
   ========================================================================== */
function stateClass(estado) {
  const key = slugify(estado);
  if (key.startsWith('archiv')) return 'is-archived';
  if (key.includes('progress') || key.includes('desarrollo') || key.includes('progreso') || key.includes('curso')) {
    return 'is-progress';
  }
  return 'is-active';
}

function normalizeCategoryKey(label) {
  const key = slugify(label);
  if (key.startsWith('infra')) return 'infrastructure';
  if (key.startsWith('sistem') || key === 'systems') return 'systems';
  if (key.startsWith('desarroll') || key === 'development') return 'development';
  if (key.startsWith('hardware')) return 'hardware';
  return key || 'development';
}

function inferRepoCategory(repo) {
  const haystack = `${repo.name ?? ''} ${repo.description ?? ''} ${Array.isArray(repo.topics) ? repo.topics.join(' ') : ''}`.toLowerCase();

  if (/(bios|spi|placa|thermal|t[eé]rmica|hardware|diagnos)/.test(haystack)) return 'hardware';
  if (/(server|self-host|infra|container|docker|network|firewall|routing)/.test(haystack)) {
    return 'infrastructure';
  }
  if (/(kernel|linux|void|root|boot|nvidia|driver|runit)/.test(haystack)) return 'systems';
  if (/(web|app|ui|css|html|api|portfolio|creditech|engine|motor|qt|appimage)/.test(haystack)) {
    return 'development';
  }

  const language = String(repo.language ?? '').toLowerCase();
  if (['shell', 'c', 'c++', 'rust', 'go'].includes(language)) return 'systems';
  return 'development';
}

function mapRepoToProject(repo) {
  const name = textOr(repo.name);
  const description = isNonEmptyString(repo.description) ? repo.description.trim() : 'No description.';
  const stack = [];
  if (isNonEmptyString(repo.language)) stack.push(repo.language.trim());
  if (Array.isArray(repo.topics)) {
    repo.topics.filter(isNonEmptyString).forEach((topic) => stack.push(topic.trim()));
  }

  return {
    id: `gh-${repo.id ?? slugify(name)}`,
    titulo: name,
    categoria: inferRepoCategory(repo),
    estado: repo.archived ? 'Archived' : 'Public',
    resumen: description,
    problema: null,
    solucion: null,
    tradeoff: null,
    stack: Array.from(new Set(stack)),
    enlaces: isNonEmptyString(repo.html_url)
      ? [{ label: 'View repository', url: repo.html_url }]
      : [],
    fork: Boolean(repo.fork),
    fuente: 'github',
  };
}

const CATEGORY_LABELS = {
  all: 'All',
  infrastructure: 'Infrastructure',
  systems: 'Systems',
  development: 'Development',
  hardware: 'Hardware',
};

function createProjectCard(project) {
  const article = el('article', 'card project-card');
  const categoryKey = normalizeCategoryKey(textOr(project.categoria));
  const categoryLabel = CATEGORY_LABELS[categoryKey] || categoryKey;
  const stateText = textOr(project.estado);
  article.dataset.category = categoryKey;
  if (project.fuente === 'github') article.dataset.source = 'github';
  else article.dataset.source = 'pinned';

  const header = el('div', 'project-header');
  const badges = el('div', 'project-badges');
  badges.appendChild(el('span', 'badge badge-accent mono', categoryLabel));
  badges.appendChild(el('span', `badge project-state mono ${stateClass(stateText)}`, stateText));
  if (project.fork) badges.appendChild(el('span', 'badge project-state mono is-fork', 'Fork'));
  header.appendChild(badges);
  article.appendChild(header);

  article.appendChild(el('h3', 'project-title', textOr(project.titulo)));
  article.appendChild(el('p', 'project-summary', textOr(project.resumen)));

  // Problem / Solution / Trade-off: only when the project provides real detail.
  const specs = [
    ['Problem', project.problema],
    ['Solution', project.solucion],
    ['Trade-off', project.tradeoff],
  ];
  const hasAnySpec = specs.some(([, value]) => isNonEmptyString(value));
  if (hasAnySpec) {
    const specsBox = el('div', 'project-specs');
    specs.forEach(([label, value]) => {
      const row = el('div');
      row.append(el('strong', '', `${label}: `), document.createTextNode(textOr(value)));
      specsBox.appendChild(row);
    });
    article.appendChild(specsBox);
  }

  const stack = nonEmptyArray(project.stack);
  if (stack.length) {
    const chipList = el('ul', 'chip-list');
    chipList.setAttribute('aria-label', `Stack: ${textOr(project.titulo)}`);
    stack.forEach((tech) => chipList.appendChild(el('li', 'chip mono', tech)));
    article.appendChild(chipList);
  }

  // Real links: only when the JSON or the API defines them.
  const links = normalizeLinks(project.enlaces);
  if (links.length) {
    const linksBox = el('div', 'project-links mono');
    links.forEach(({ label, url }) => {
      const link = el('a', 'project-link', label);
      link.href = url;
      if (/^https?:/i.test(url)) {
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
      }
      linksBox.appendChild(link);
    });
    article.appendChild(linksBox);
  }

  return article;
}

/** Combines featured projects and public repositories without duplicates (by title/name). */
function getCombinedProjects() {
  const seen = new Set();
  const combined = [];

  const pushUnique = (project) => {
    const key = repoKey(project.titulo);
    if (!key || seen.has(key) || GITHUB_EXCLUDED.has(key)) return;
    seen.add(key);
    combined.push(project);
  };

  state.pinned.forEach(pushUnique);
  state.github.forEach(pushUnique);
  return combined;
}

function getFilteredProjects() {
  const all = getCombinedProjects();
  if (state.activeFilter === 'all') return all;
  return all.filter((project) => project.categoria === state.activeFilter);
}

function updateProjectsStatus(statusEl, visible, all) {
  if (!statusEl) return;
  const pinnedCount = state.pinned.length;
  const githubCount = Math.max(0, all.length - pinnedCount);
  const countText =
    visible.length === 1 ? 'Showing 1 project' : `Showing ${visible.length} projects`;
  const sourceText = `${pinnedCount} featured and ${githubCount} ${
    githubCount === 1 ? 'public repository' : 'public repositories'
  }`;
  if (state.githubStatus === 'loading') {
    statusEl.textContent = `${countText} · ${sourceText} · loading GitHub…`;
  } else if (state.githubStatus === 'error') {
    statusEl.textContent = `${countText} · ${sourceText} · could not load public repositories.`;
  } else if (state.githubStatus === 'stale') {
    statusEl.textContent = `${countText} · ${sourceText} · showing previous GitHub cache.`;
  } else {
    statusEl.textContent = `${countText} · ${sourceText}.`;
  }
}

function renderProjects({ animate = false } = {}) {
  const grid = document.getElementById('projects-grid');
  const statusEl = document.getElementById('projects-status');
  if (!grid) return;

  const all = getCombinedProjects();
  const visible = getFilteredProjects();
  const reduceMotion = prefersReducedMotion();
  const canAnimate =
    animate &&
    !reduceMotion &&
    grid.children.length > 0 &&
    typeof grid.animate === 'function';
  const previousHeight = canAnimate ? grid.getBoundingClientRect().height : 0;

  unobserveReveal(grid.children);
  if (visible.length) {
    grid.replaceChildren(...visible.map(createProjectCard));
  } else {
    grid.replaceChildren(el('p', 'card projects-empty', 'No projects in this category.'));
  }

  // Only a smooth vertical reveal on initial render; on filter switches, keep
  // cards immediately visible so they don't stay hidden if the grid shrinks.
  if (!animate) {
    observeReveal(grid.children);
  }
  updateProjectsStatus(statusEl, visible, all);

  if (!canAnimate) return;

  // Animate the grid height so the sections below glide instead of jumping.
  const nextHeight = grid.getBoundingClientRect().height;
  if (Math.abs(previousHeight - nextHeight) > 1) {
    grid.animate(
      [{ height: `${previousHeight}px` }, { height: `${nextHeight}px` }],
      { duration: 280, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' }
    );
  }
  grid.animate(
    [
      { opacity: 0.55, transform: 'translateY(6px)' },
      { opacity: 1, transform: 'translateY(0)' },
    ],
    { duration: 280, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' }
  );
}

function buildProjectFilters() {
  const filterBar = document.getElementById('project-filters');
  if (!filterBar) return;

  const categories = ['all', 'infrastructure', 'systems', 'development', 'hardware'].map((key) => ({
    key,
    label: CATEGORY_LABELS[key],
  }));

  const buttons = categories.map(({ key, label }) => {
    const btn = el('button', 'filter-btn', label);
    btn.type = 'button';
    btn.dataset.filter = key;
    btn.setAttribute('aria-pressed', String(key === state.activeFilter));
    btn.addEventListener('click', () => {
      if (state.activeFilter === key) return;
      state.activeFilter = key;
      filterBar.querySelectorAll('.filter-btn').forEach((b) => {
        b.setAttribute('aria-pressed', String(b === btn));
      });
      renderProjects({ animate: true });
    });
    return btn;
  });

  filterBar.replaceChildren(...buttons);
}

/* --------------------------------------------------------------------------
   GitHub API + localStorage cache (10 minutes)
   -------------------------------------------------------------------------- */
function readGitHubCache({ allowStale = false } = {}) {
  try {
    const raw = window.localStorage.getItem(GITHUB_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.repos)) return null;
    if (typeof parsed.ts !== 'number') return null;
    if (!allowStale && Date.now() - parsed.ts >= GITHUB_CACHE_TTL_MS) return null;
    return { repos: parsed.repos, stale: allowStale && Date.now() - parsed.ts >= GITHUB_CACHE_TTL_MS };
  } catch {
    return null;
  }
}

function writeGitHubCache(repos) {
  try {
    window.localStorage.setItem(GITHUB_CACHE_KEY, JSON.stringify({ ts: Date.now(), repos }));
  } catch {
    /* private mode / quota: continue without cache */
  }
}

async function fetchGitHubRepos() {
  const fresh = readGitHubCache();
  if (fresh) return { repos: fresh.repos, source: 'cache' };

  try {
    const response = await fetch(GITHUB_API_URL, {
      headers: { Accept: 'application/vnd.github+json' },
      cache: 'no-store',
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    if (!Array.isArray(data)) throw new Error('Unexpected GitHub response');
    writeGitHubCache(data);
    return { repos: data, source: 'network' };
  } catch (error) {
    const stale = readGitHubCache({ allowStale: true });
    if (stale) return { repos: stale.repos, source: 'stale' };
    throw error;
  }
}

async function refreshGitHubRepos() {
  try {
    const { repos, source } = await fetchGitHubRepos();
    state.github = repos
      .filter(
        (repo) =>
          repo &&
          typeof repo === 'object' &&
          isNonEmptyString(repo.name) &&
          !GITHUB_EXCLUDED.has(repoKey(repo.name))
      )
      .map(mapRepoToProject);
    state.githubStatus = source === 'stale' ? 'stale' : 'ready';
  } catch (error) {
    state.github = [];
    state.githubStatus = 'error';
    console.warn(
      '[ANOMALI0x00] Could not load public GitHub repositories; showing featured projects only.',
      error
    );
  }
  renderProjects({ animate: true });
}

function applyProjects(data) {
  const pinned = Array.isArray(data.proyectosDestacados) ? data.proyectosDestacados : [];
  state.pinned = pinned
    .filter((p) => p && typeof p === 'object' && isNonEmptyString(p.titulo))
    .map((p) => ({
      id: textOr(p.id, slugify(p.titulo)),
      titulo: p.titulo.trim(),
      categoria: normalizeCategoryKey(textOr(p.categoria)),
      estado: textOr(p.estado),
      resumen: textOr(p.resumen),
      problema: p.problema,
      solucion: p.solucion,
      tradeoff: p.tradeoff,
      stack: nonEmptyArray(p.stack),
      enlaces: Array.isArray(p.enlaces) ? p.enlaces : [],
      fuente: 'pinned',
    }));
  state.github = [];
  state.githubStatus = 'loading';
  state.activeFilter = 'all';

  buildProjectFilters();
  renderProjects();
  refreshGitHubRepos();
}

/* ==========================================================================
   4. CONTACT (no form)
   ========================================================================== */
const CONTACT_ICON_PATHS = {
  github:
    'M12 .5C5.65.5.5 5.65.5 12c0 5.08 3.29 9.39 7.86 10.91.58.11.79-.25.79-.56 0-.28-.01-1.02-.02-2-3.2.7-3.88-1.54-3.88-1.54-.52-1.33-1.28-1.69-1.28-1.69-1.05-.72.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.77 2.7 1.26 3.36.96.1-.75.4-1.26.73-1.55-2.55-.29-5.24-1.28-5.24-5.68 0-1.26.45-2.28 1.19-3.09-.12-.29-.52-1.46.11-3.05 0 0 .97-.31 3.18 1.18a11.1 11.1 0 0 1 2.9-.39c.98 0 1.98.13 2.9.39 2.2-1.49 3.17-1.18 3.17-1.18.63 1.59.23 2.76.11 3.05.74.81 1.19 1.83 1.19 3.09 0 4.41-2.69 5.38-5.25 5.67.41.36.78 1.06.78 2.14 0 1.55-.01 2.79-.01 3.17 0 .31.21.68.8.56A11.51 11.51 0 0 0 23.5 12C23.5 5.65 18.35.5 12 .5z',
  linkedin:
    'M20.45 20.45h-3.56v-5.57c0-1.33-.03-3.04-1.85-3.04-1.85 0-2.14 1.45-2.14 2.94v5.67H9.34V9h3.42v1.56h.05c.48-.9 1.64-1.85 3.37-1.85 3.6 0 4.27 2.37 4.27 5.46v6.28zM5.34 7.43a2.06 2.06 0 1 1 0-4.12 2.06 2.06 0 0 1 0 4.12zM7.12 20.45H3.56V9h3.56v11.45zM22.22 0H1.77C.79 0 0 .77 0 1.72v20.55C0 23.23.79 24 1.77 24h20.45c.98 0 1.78-.77 1.78-1.73V1.72C24 .77 23.2 0 22.22 0z',
};

function gmailComposeUrl(email) {
  return `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(email).replace(/%40/g, '@')}`;
}

function inferContactIcon(label) {
  const key = slugify(label);
  if (key.includes('github')) return 'github';
  if (key.includes('linkedin')) return 'linkedin';
  if (key.includes('email') || key.includes('mail') || key.includes('correo')) return 'email';
  return 'email';
}

function createContactIcon(icon) {
  const svgNs = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(svgNs, 'svg');
  svg.setAttribute('class', 'contact-icon-svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');

  if (icon === 'github' || icon === 'linkedin') {
    svg.setAttribute('fill', 'currentColor');
    const path = document.createElementNS(svgNs, 'path');
    path.setAttribute('d', CONTACT_ICON_PATHS[icon]);
    svg.appendChild(path);
  } else {
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.8');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    const rect = document.createElementNS(svgNs, 'rect');
    rect.setAttribute('x', '3');
    rect.setAttribute('y', '5');
    rect.setAttribute('width', '18');
    rect.setAttribute('height', '14');
    rect.setAttribute('rx', '2');
    const path = document.createElementNS(svgNs, 'path');
    path.setAttribute('d', 'm3 7 9 6 9-6');
    svg.append(rect, path);
  }
  return svg;
}

function buildContactChannels(contact) {
  const channels = [];
  const email = getEmail();
  const rawLinks = Array.isArray(contact.enlaces) ? contact.enlaces : [];

  rawLinks.forEach((item) => {
    if (!item || typeof item !== 'object') return;
    const label = isNonEmptyString(item.label) ? item.label.trim() : '';
    if (!label) return;

    const rawUrl = item.url ?? item.href;
    const url = safeUrl(rawUrl);
    if (!url) return;

    const icon = isNonEmptyString(item.icon) ? item.icon.trim().toLowerCase() : inferContactIcon(label);
    let href = url;
    if (icon === 'email') {
      const to = /^mailto:/i.test(url) ? url.replace(/^mailto:/i, '').split('?')[0] : email;
      if (!to) return;
      href = gmailComposeUrl(to);
    }

    channels.push({
      label,
      icon,
      href,
      ariaLabel: isNonEmptyString(item.ariaLabel) ? item.ariaLabel.trim() : label,
    });
  });

  if (email && !channels.some((channel) => channel.icon === 'email')) {
    channels.push({
      label: 'Email',
      icon: 'email',
      href: gmailComposeUrl(email),
      ariaLabel: `Compose email to ${email} in Gmail`,
    });
  }
  return channels;
}

function applyContact(data) {
  const contact = data.contacto;
  if (!contact) return;

  const lead = document.getElementById('contact-lead');
  if (lead) lead.textContent = textOr(contact.texto);

  const availability = document.getElementById('contact-availability');
  if (availability) {
    const text = isNonEmptyString(contact.disponibilidad) ? contact.disponibilidad.trim() : '';
    availability.textContent = text;
    availability.hidden = !text;
  }

  const linksList = document.getElementById('contact-links');
  const channels = buildContactChannels(contact);
  if (linksList) {
    linksList.replaceChildren(
      ...channels.map(({ label, icon, href, ariaLabel }) => {
        const li = document.createElement('li');
        const control = el('a', 'contact-icon');
        control.href = href;
        control.setAttribute('aria-label', ariaLabel);
        if (/^https?:/i.test(href)) {
          control.target = '_blank';
          control.rel = 'noopener noreferrer';
        }
        const box = el('span', 'contact-icon-box');
        box.appendChild(createContactIcon(icon));
        control.append(box, el('span', 'contact-icon-label mono', label));
        li.appendChild(control);
        return li;
      })
    );
    linksList.hidden = channels.length === 0;
  }
}

function applyData(data) {
  state.data = data;
  // Same order as the DOM: Hero → About me → Stack and OS → Experience → Projects → Contact.
  applyMeta(data);
  applyHero(data);
  applyAbout(data);
  applyStack(data);
  applyExperience(data);
  applyProjects(data);
  applyContact(data);
}

export async function loadPortfolioData() {
  try {
    const response = await fetch(DATA_URL, { cache: 'no-cache' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const json = await response.json();
    const data = json?.portfolioData;
    if (!data || typeof data !== 'object') throw new Error('Missing portfolioData key');
    applyData(data);
  } catch (error) {
    // The static HTML already contains the same content: the site stays usable.
    console.warn(
      '[ANOMALI0x00] Could not load portfolio-data.json; keeping the static content.',
      error
    );
  }
}
