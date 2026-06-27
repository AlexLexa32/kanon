const ODE_NUMBERS = ["1", "3", "4", "5", "6", "7", "8", "9"];

const STORAGE_KEYS = {
  composer: "canon-site.azbyka-composer.v3",
  cache: "canon-site.azbyka-cache.v1",
};

const EXAMPLE_SOURCES = [
  {
    url: "https://azbyka.ru/molitvoslov/kanon-prepodobnomu-serafimu-sarovskomu.html",
    tropariaCount: 2,
    overrides: "",
  },
  {
    url: "https://azbyka.ru/molitvoslov/kanon-svjatitelju-nikolaju-arhiepiskopu-mir-likijskih-chudotvorcu.html",
    tropariaCount: 2,
    overrides: "9=1",
  },
];

const elements = {
  sourceList: document.getElementById("source-list"),
  irmosSource: document.getElementById("irmos-source"),
  includeIrmos: document.getElementById("include-irmos"),
  includeKatavasia: document.getElementById("include-katavasia"),
  showLabels: document.getElementById("show-labels"),
  repeatRefrains: document.getElementById("repeat-refrains"),
  output: document.getElementById("output"),
  outputMeta: document.getElementById("output-meta"),
  globalStatus: document.getElementById("global-status"),
  generateButton: document.getElementById("generate-output"),
};

const state = {
  sources: [],
  settings: {
    includeIrmos: true,
    includeKatavasia: true,
    showLabels: true,
    repeatRefrains: false,
    irmosSourceUid: "",
  },
  cache: {},
  outputText: "",
  isGenerating: false,
};

function createEmptyCanon(id = "") {
  return {
    id,
    title: "",
    saint: "",
    refrain: "",
    sourceUrl: "",
    odes: Object.fromEntries(
      ODE_NUMBERS.map((ode) => [
        ode,
        {
          irmos: "",
          troparia: [],
          theotokion: "",
          katavasia: "",
        },
      ]),
    ),
  };
}

function createSource(initial = {}) {
  return {
    uid: initial.uid || `source-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`,
    url: String(initial.url || "").trim(),
    tropariaCount: clampNumber(initial.tropariaCount, 1, 12, 4),
    overrides: String(initial.overrides || "").trim(),
    theotokiaPolicy: normalizeTheotokiaPolicy(initial.theotokiaPolicy, "fill"),
    resolvedTitle: String(initial.resolvedTitle || "").trim(),
    normalizedUrl: String(initial.normalizedUrl || "").trim(),
    status: initial.status || { type: "", message: "" },
  };
}

function defaultSources() {
  return [createSource()];
}

function clampNumber(value, min, max, fallback) {
  const number = Number(value);

  if (!Number.isFinite(number)) {
    return fallback;
  }

  return Math.min(max, Math.max(min, Math.round(number)));
}

function sanitizeSource(rawSource) {
  return createSource(rawSource && typeof rawSource === "object" ? rawSource : {});
}

function normalizeTheotokiaPolicy(value, fallback = "fill") {
  return ["always", "fill", "never"].includes(value) ? value : fallback;
}

function saveComposer() {
  const payload = {
    sources: state.sources.map((source) => ({
      uid: source.uid,
      url: source.url,
      tropariaCount: source.tropariaCount,
      overrides: source.overrides,
      theotokiaPolicy: source.theotokiaPolicy,
      resolvedTitle: source.resolvedTitle,
      normalizedUrl: source.normalizedUrl,
    })),
    settings: state.settings,
  };

  localStorage.setItem(STORAGE_KEYS.composer, JSON.stringify(payload));
}

function saveCache() {
  localStorage.setItem(STORAGE_KEYS.cache, JSON.stringify(state.cache));
}

function loadComposer() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEYS.composer) || "null");

    if (saved && typeof saved === "object") {
      const legacyTheotokiaPolicy =
        saved.settings?.includeTheotokia === false
          ? "never"
          : saved.settings?.theotokiaMode === "extra"
            ? "always"
            : "fill";

      state.sources = Array.isArray(saved.sources) && saved.sources.length
        ? saved.sources.map((source) => ({
          ...sanitizeSource(source),
          theotokiaPolicy: normalizeTheotokiaPolicy(source?.theotokiaPolicy, legacyTheotokiaPolicy),
        }))
        : defaultSources();

      state.settings = {
        includeIrmos: saved.settings?.includeIrmos !== false,
        includeKatavasia: saved.settings?.includeKatavasia !== false,
        showLabels: saved.settings?.showLabels !== false,
        repeatRefrains: saved.settings?.repeatRefrains === true,
        irmosSourceUid: String(saved.settings?.irmosSourceUid || "").trim(),
      };
      return;
    }
  } catch (error) {
    console.warn("Не удалось прочитать сохраненные настройки.", error);
  }

  state.sources = defaultSources();
}

function loadCache() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEYS.cache) || "null");
    state.cache = saved && typeof saved === "object" ? saved : {};
  } catch (error) {
    console.warn("Не удалось прочитать кеш канонов.", error);
    state.cache = {};
  }
}

function hydrateSourceTitlesFromCache() {
  state.sources.forEach((source) => {
    const sourceInfo = normalizeAzbykaUrl(source.url);

    if (sourceInfo.error) {
      return;
    }

    source.normalizedUrl = sourceInfo.normalizedUrl;

    if (!source.resolvedTitle && state.cache[sourceInfo.normalizedUrl]?.canon?.title) {
      source.resolvedTitle = state.cache[sourceInfo.normalizedUrl].canon.title;
    }
  });
}

function cleanText(value) {
  return String(value || "")
    .replace(/\u00a0/g, " ")
    .replace(/\s+/g, " ")
    .replace(/\s*\/\s*/g, " / ")
    .trim();
}

function normalizeForMatch(value) {
  return cleanText(value)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

function sliceAfterComparablePrefix(text, prefixLength) {
  const chars = Array.from(cleanText(text));
  let normalized = "";
  const positions = [];

  chars.forEach((char, index) => {
    const base = char
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase();

    if (!base) {
      return;
    }

    Array.from(base).forEach((piece) => {
      normalized += piece;
      positions.push(index);
    });
  });

  if (prefixLength <= 0 || prefixLength > normalized.length) {
    return cleanText(text);
  }

  const cutIndex = positions[prefixLength - 1] + 1;
  return cleanText(chars.slice(cutIndex).join("")).replace(/^[,.;:)\]-]+\s*/, "");
}

function decodeHtmlText(value) {
  const parser = new DOMParser();
  const doc = parser.parseFromString(`<body>${value || ""}</body>`, "text/html");
  return cleanText(doc.body.textContent || "");
}

function parseOverrides(rawText) {
  const text = String(rawText || "").trim();

  if (!text) {
    return { values: {}, error: "" };
  }

  const result = {};
  const segments = text.split(",");

  for (const segment of segments) {
    const chunk = segment.trim();

    if (!chunk) {
      continue;
    }

    const match = chunk.match(/^(\d)\s*[:=]\s*(\d{1,2})$/);

    if (!match) {
      return { values: {}, error: `Не удалось понять запись "${chunk}". Используйте формат 1=4, 3=2.` };
    }

    const [, ode, value] = match;

    if (!ODE_NUMBERS.includes(ode)) {
      return { values: {}, error: `Песнь ${ode} не поддерживается.` };
    }

    result[ode] = clampNumber(value, 1, 12, 4);
  }

  return { values: result, error: "" };
}

function normalizeAzbykaUrl(rawUrl) {
  const value = String(rawUrl || "").trim();

  if (!value) {
    return { error: "Вставьте ссылку на канон с Азбуки Веры." };
  }

  let url;

  try {
    url = new URL(value);
  } catch (error) {
    return { error: "Ссылка выглядит некорректно." };
  }

  const hostname = url.hostname.toLowerCase();

  if (hostname !== "azbyka.ru" && hostname !== "www.azbyka.ru") {
    return { error: "Пока поддерживаются только ссылки с azbyka.ru." };
  }

  if (!url.pathname.startsWith("/molitvoslov/")) {
    return { error: "Нужна ссылка именно из раздела Молитвослова Азбуки Веры." };
  }

  const match = url.pathname.match(/\/([^/]+)\.html$/i);

  if (!match) {
    return { error: "Ожидается прямая ссылка на страницу канона вида ...html." };
  }

  const slug = match[1];
  const normalizedUrl = `https://azbyka.ru/molitvoslov/${slug}.html`;

  return {
    normalizedUrl,
    slug,
    apiUrl:
      `https://azbyka.ru/molitvoslov/wp-json/wp/v2/posts?slug=${encodeURIComponent(slug)}` +
      "&_fields=slug,title,content",
  };
}

function splitLabeledParagraph(text) {
  const match = text.match(/^([^:]{2,50}):\s*(.+)$/);

  if (!match) {
    return null;
  }

  return {
    label: cleanText(match[1]),
    value: cleanText(match[2]),
  };
}

function normalizeLabel(label) {
  return normalizeForMatch(label);
}

function parseCanonFromAzbyka(post, sourceInfo) {
  const canon = createEmptyCanon(sourceInfo.slug);
  const parser = new DOMParser();
  const doc = parser.parseFromString(post.content?.rendered || "", "text/html");

  canon.title = decodeHtmlText(post.title?.rendered || sourceInfo.slug);
  canon.saint = canon.title.replace(/^Канон\s+/i, "").trim() || canon.title;
  canon.sourceUrl = sourceInfo.normalizedUrl;

  let currentOdeNumber = "";
  let pendingTheotokion = false;

  for (const node of doc.body.querySelectorAll("h3, h4, p, h6")) {
    const tag = node.tagName.toLowerCase();
    const text = cleanText(node.textContent || "");

    if (!text) {
      continue;
    }

    if (tag === "h3" || tag === "h4") {
      const headingComparable = normalizeForMatch(text);
      const odeMatch = headingComparable.match(/^песнь\s+([1-9])$/);

      if (odeMatch && ODE_NUMBERS.includes(odeMatch[1])) {
        currentOdeNumber = odeMatch[1];
      } else {
        currentOdeNumber = "";
      }

      pendingTheotokion = false;
      continue;
    }

    if (!currentOdeNumber) {
      continue;
    }

    const currentOde = canon.odes[currentOdeNumber];
    const comparable = normalizeForMatch(text);

    if (comparable.startsWith("господи помилуй")) {
      pendingTheotokion = false;
      continue;
    }

    if (
      comparable.startsWith("слава отцу") ||
      comparable.startsWith("слава:") ||
      comparable.startsWith("благословим отца")
    ) {
      const gloryPrefix = comparable.match(/^(слава отцу.*?духу[.!:,;]?\s*)/);

      if (gloryPrefix) {
        const remainder = sliceAfterComparablePrefix(text, gloryPrefix[1].length);

        if (remainder) {
          currentOde.troparia.push(remainder);
        }
      }

      pendingTheotokion = false;
      continue;
    }

    if (comparable.startsWith("и ныне")) {
      const nowPrefix = comparable.match(/^(и ныне.*?аминь[.!:,;]?\s*)/);

      if (nowPrefix) {
        const remainder = sliceAfterComparablePrefix(text, nowPrefix[1].length);

        if (remainder) {
          currentOde.theotokion = remainder;
          pendingTheotokion = false;
          continue;
        }
      }

      pendingTheotokion = true;
      continue;
    }

    if (comparable.startsWith("богородичен")) {
      const theotokionPrefix = comparable.match(/^(богородичен[.!:,;]?\s*)/);

      if (theotokionPrefix) {
        const remainder = sliceAfterComparablePrefix(text, theotokionPrefix[1].length);

        if (remainder) {
          currentOde.theotokion = remainder;
          pendingTheotokion = false;
          continue;
        }
      }

      pendingTheotokion = true;
      continue;
    }

    const labeled = splitLabeledParagraph(text);

    if (labeled) {
      const label = normalizeLabel(labeled.label);

      if (label.startsWith("ирмос")) {
        currentOde.irmos = labeled.value;
        pendingTheotokion = false;
        continue;
      }

      if (label.startsWith("припев")) {
        if (!canon.refrain) {
          canon.refrain = labeled.value;
        }
        pendingTheotokion = false;
        continue;
      }

      if (label.includes("богородич")) {
        currentOde.theotokion = labeled.value;
        pendingTheotokion = false;
        continue;
      }

      if (label.startsWith("катавас")) {
        currentOde.katavasia = labeled.value;
        pendingTheotokion = false;
        continue;
      }
    }

    if (pendingTheotokion && !currentOde.theotokion) {
      currentOde.theotokion = text;
      pendingTheotokion = false;
      continue;
    }

    currentOde.troparia.push(text);
    pendingTheotokion = false;
  }

  const hasOdes = ODE_NUMBERS.some((ode) => {
    const data = canon.odes[ode];
    return data.irmos || data.troparia.length || data.theotokion || data.katavasia;
  });

  if (!hasOdes) {
    throw new Error("Не удалось выделить песни канона из ответа Азбуки Веры.");
  }

  return canon;
}

function setSourceStatus(source, type, message) {
  source.status = { type, message };
}

function getSourceLabel(source, index) {
  if (source.resolvedTitle) {
    return source.resolvedTitle;
  }

  if (source.url) {
    const normalized = normalizeAzbykaUrl(source.url);
    if (!normalized.error) {
      return normalized.slug;
    }
  }

  return `Источник ${index + 1}`;
}

function syncSettingsToInputs() {
  elements.includeIrmos.checked = state.settings.includeIrmos;
  elements.includeKatavasia.checked = state.settings.includeKatavasia;
  elements.showLabels.checked = state.settings.showLabels;
  elements.repeatRefrains.checked = state.settings.repeatRefrains;
}

function updateIrmosSourceOptions() {
  elements.irmosSource.innerHTML = "";

  if (!state.sources.length) {
    const option = document.createElement("option");
    option.value = "";
    option.textContent = "Сначала добавьте ссылку";
    elements.irmosSource.appendChild(option);
    return;
  }

  if (!state.sources.some((source) => source.uid === state.settings.irmosSourceUid)) {
    state.settings.irmosSourceUid = state.sources[0].uid;
  }

  state.sources.forEach((source, index) => {
    const option = document.createElement("option");
    option.value = source.uid;
    option.textContent = getSourceLabel(source, index);
    option.selected = source.uid === state.settings.irmosSourceUid;
    elements.irmosSource.appendChild(option);
  });
}

function renderSourceList() {
  elements.sourceList.innerHTML = "";

  if (!state.sources.length) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    empty.textContent = "Список пуст. Добавьте хотя бы одну ссылку на канон.";
    elements.sourceList.appendChild(empty);
    updateIrmosSourceOptions();
    saveComposer();
    return;
  }

  state.sources.forEach((source, index) => {
    const card = document.createElement("div");
    card.className = "source-card";

    const grid = document.createElement("div");
    grid.className = "source-grid";
    grid.innerHTML = `
      <label class="field source-url-field">
        <span>Ссылка ${index + 1}</span>
        <input data-role="url" type="text" value="${escapeHtml(source.url)}" placeholder="https://azbyka.ru/molitvoslov/kanon-...html">
      </label>
      <label class="field source-count-field">
        <span>Тропарей</span>
        <input data-role="count" type="number" min="1" max="12" value="${source.tropariaCount}">
      </label>
      <label class="field source-overrides-field">
        <span>По песням</span>
        <input data-role="overrides" type="text" value="${escapeHtml(source.overrides)}" placeholder="1=4, 3=2, 9=1">
      </label>
      <label class="field source-theotokia-field">
        <span>Богородичен</span>
        <select data-role="theotokia-policy">
          <option value="always"${source.theotokiaPolicy === "always" ? " selected" : ""}>Добавлять</option>
          <option value="fill"${source.theotokiaPolicy === "fill" ? " selected" : ""}>Если не хватает</option>
          <option value="never"${source.theotokiaPolicy === "never" ? " selected" : ""}>Не добавлять</option>
        </select>
      </label>
      <button data-role="remove" class="ghost-button icon-button source-remove-button" type="button">Убрать</button>
    `;

    const status = document.createElement("p");
    status.className = "status-line";

    if (source.status?.message) {
      status.textContent = source.status.message;
      if (source.status.type) {
        status.classList.add(source.status.type);
      }
    } else if (source.resolvedTitle) {
      status.textContent = `Готово: ${source.resolvedTitle}`;
      status.classList.add("success");
    } else {
      status.textContent = "Ссылка еще не загружалась.";
    }

    const urlInput = grid.querySelector('[data-role="url"]');
    const countInput = grid.querySelector('[data-role="count"]');
    const overridesInput = grid.querySelector('[data-role="overrides"]');
    const theotokiaPolicyInput = grid.querySelector('[data-role="theotokia-policy"]');
    const removeButton = grid.querySelector('[data-role="remove"]');

    urlInput.addEventListener("input", (event) => {
      source.url = event.target.value.trim();
      source.resolvedTitle = "";
      source.normalizedUrl = "";
      source.status = { type: "", message: "" };
      status.textContent = "Ссылка изменена. При следующей сборке канон будет считан заново.";
      status.className = "status-line";
      saveComposer();
      updateIrmosSourceOptions();
    });

    countInput.addEventListener("input", (event) => {
      source.tropariaCount = clampNumber(event.target.value, 1, 12, 4);
      saveComposer();
    });

    overridesInput.addEventListener("input", (event) => {
      source.overrides = event.target.value.trim();
      saveComposer();
    });

    theotokiaPolicyInput.addEventListener("change", (event) => {
      source.theotokiaPolicy = normalizeTheotokiaPolicy(event.target.value, "fill");
      saveComposer();
    });

    removeButton.addEventListener("click", () => {
      state.sources = state.sources.filter((item) => item.uid !== source.uid);
      renderAll();
    });

    card.append(grid, status);
    elements.sourceList.appendChild(card);
  });

  updateIrmosSourceOptions();
  saveComposer();
}

function escapeHtml(value) {
  return String(value || "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function renderAll() {
  syncSettingsToInputs();
  renderSourceList();
}

function setGlobalStatus(message) {
  elements.globalStatus.textContent = message;
}

function setGeneratingState(isGenerating) {
  state.isGenerating = isGenerating;
  elements.generateButton.disabled = isGenerating;
  elements.generateButton.textContent = isGenerating ? "Собираю..." : "Собрать канон";
}

async function fetchCanonForSource(source) {
  try {
    const sourceInfo = normalizeAzbykaUrl(source.url);

    if (sourceInfo.error) {
      throw new Error(sourceInfo.error);
    }

    const overrides = parseOverrides(source.overrides);

    if (overrides.error) {
      throw new Error(overrides.error);
    }

    source.normalizedUrl = sourceInfo.normalizedUrl;

    if (state.cache[sourceInfo.normalizedUrl]?.canon) {
      const cachedCanon = state.cache[sourceInfo.normalizedUrl].canon;
      source.resolvedTitle = cachedCanon.title;
      setSourceStatus(source, "success", `Загружено из кеша: ${cachedCanon.title}`);
      renderSourceList();
      return {
        canon: cachedCanon,
        overrides: overrides.values,
        requestedDefaultCount: source.tropariaCount,
      };
    }

    setSourceStatus(source, "loading", "Загружаю канон с Азбуки Веры...");
    renderSourceList();

    const response = await fetch(sourceInfo.apiUrl, {
      headers: {
        Accept: "application/json",
      },
    });

    if (!response.ok) {
      throw new Error(`Азбука Веры вернула ошибку ${response.status}.`);
    }

    const posts = await response.json();

    if (!Array.isArray(posts) || !posts.length) {
      throw new Error("По этой ссылке не найден канон в JSON API Азбуки Веры.");
    }

    const canon = parseCanonFromAzbyka(posts[0], sourceInfo);

    state.cache[sourceInfo.normalizedUrl] = {
      canon,
      savedAt: new Date().toISOString(),
    };
    saveCache();

    source.resolvedTitle = canon.title;
    setSourceStatus(source, "success", `Импортирован: ${canon.title}`);
    renderSourceList();

    return {
      canon,
      overrides: overrides.values,
      requestedDefaultCount: source.tropariaCount,
    };
  } catch (error) {
    setSourceStatus(source, "error", error.message || "Не удалось загрузить канон.");
    renderSourceList();
    throw error;
  }
}

function getRequestedTropariaCount(item, ode) {
  return item.overrides[ode] || clampNumber(item.requestedDefaultCount, 1, 12, 4);
}

function planOdeItems(odeData, requestedCount, theotokiaPolicy) {
  const count = clampNumber(requestedCount, 1, 12, 4);
  const policy = normalizeTheotokiaPolicy(theotokiaPolicy, "fill");
  const hasTheotokion = policy !== "never" && Boolean(odeData.theotokion);

  if (policy === "always") {
    const troparia = odeData.troparia.slice(0, count);
    return {
      troparia,
      includeTheotokion: hasTheotokion,
      missingItems: Math.max(0, count - odeData.troparia.length),
    };
  }

  if (policy === "never") {
    const troparia = odeData.troparia.slice(0, count);
    return {
      troparia,
      includeTheotokion: false,
      missingItems: Math.max(0, count - odeData.troparia.length),
    };
  }

  let includeTheotokion = false;
  const troparia = odeData.troparia.slice(0, count);

  if (hasTheotokion && troparia.length < count) {
    includeTheotokion = true;
  }

  const availableItems = odeData.troparia.length + (includeTheotokion ? 1 : 0);

  return {
    troparia,
    includeTheotokion,
    missingItems: Math.max(0, count - availableItems),
  };
}

async function generateOutput() {
  if (!state.sources.length) {
    setGlobalStatus("Сначала добавьте хотя бы одну ссылку.");
    return;
  }

  setGeneratingState(true);
  setGlobalStatus("Проверяю ссылки и собираю каноны...");

  try {
    const loadedItems = [];

    for (const source of state.sources) {
      const item = await fetchCanonForSource(source);
      loadedItems.push({
        source,
        canon: item.canon,
        overrides: item.overrides,
        requestedDefaultCount: item.requestedDefaultCount,
      });
    }

    const irmosItem =
      loadedItems.find((item) => item.source.uid === state.settings.irmosSourceUid) || loadedItems[0];
    state.settings.irmosSourceUid = irmosItem.source.uid;

    const outputLines = [];
    let totalTroparia = 0;
    let totalTheotokia = 0;
    let missingTroparia = 0;

    outputLines.push("Общий канон");
    outputLines.push(
      `Составлен из: ${loadedItems.map((item) => item.canon.title).join("; ")}`,
    );
    outputLines.push(`Ирмосы: ${irmosItem.canon.title}`);
    outputLines.push("");

    ODE_NUMBERS.forEach((ode) => {
      const hasAnyContent = loadedItems.some((item) => {
        const odeData = item.canon.odes[ode];
        return odeData.irmos || odeData.troparia.length || odeData.theotokion || odeData.katavasia;
      });

      if (!hasAnyContent) {
        return;
      }

      outputLines.push(`Песнь ${ode}`);

      if (state.settings.includeIrmos && irmosItem.canon.odes[ode].irmos) {
        outputLines.push(`Ирмос: ${irmosItem.canon.odes[ode].irmos}`);
        outputLines.push("");
      }

      loadedItems.forEach((item) => {
        const odeData = item.canon.odes[ode];
        const requestedCount = getRequestedTropariaCount(item, ode);
        const planned = planOdeItems(odeData, requestedCount, item.source.theotokiaPolicy);
        const troparia = planned.troparia;

        if (!troparia.length && !planned.includeTheotokion) {
          return;
        }

        if (state.settings.showLabels) {
          outputLines.push(item.canon.title);
        }

        troparia.forEach((troparion, index) => {
          if (state.settings.repeatRefrains && item.canon.refrain) {
            outputLines.push(`Припев: ${item.canon.refrain}`);
          }

          outputLines.push(`${index + 1}. ${troparion}`);
          outputLines.push("");
        });

        totalTroparia += troparia.length;
        missingTroparia += planned.missingItems;

        if (planned.includeTheotokion) {
          outputLines.push(`Богородичен: ${odeData.theotokion}`);
          outputLines.push("");
          totalTheotokia += 1;
        }
      });

      if (state.settings.includeKatavasia && irmosItem.canon.odes[ode].katavasia) {
        outputLines.push(`Катавасия: ${irmosItem.canon.odes[ode].katavasia}`);
        outputLines.push("");
      }
    });

    state.outputText = outputLines.join("\n").trim();
    elements.output.value = state.outputText;

    const metaParts = [
      `${loadedItems.length} канона`,
      `${totalTroparia} обычных тропарей в сборке`,
    ];

    if (totalTheotokia > 0) {
      metaParts.push(`${totalTheotokia} богородичнов`);
    }

    if (missingTroparia > 0) {
      metaParts.push(`не хватило ${missingTroparia} текстов по вашим настройкам`);
    }

    elements.outputMeta.textContent = metaParts.join(" · ");
    setGlobalStatus("Канон собран.");
    saveComposer();
  } catch (error) {
    state.outputText = "";
    elements.output.value = "";
    elements.outputMeta.textContent = "";
    setGlobalStatus(error.message || "Не удалось собрать канон.");
  } finally {
    setGeneratingState(false);
  }
}

async function copyOutput() {
  if (!state.outputText) {
    setGlobalStatus("Сначала соберите канон.");
    return;
  }

  try {
    await navigator.clipboard.writeText(state.outputText);
    setGlobalStatus("Текст скопирован в буфер обмена.");
  } catch (error) {
    elements.output.select();
    document.execCommand("copy");
    setGlobalStatus("Текст скопирован через запасной режим.");
  }
}

function downloadOutput() {
  if (!state.outputText) {
    setGlobalStatus("Сначала соберите канон.");
    return;
  }

  const blob = new Blob([state.outputText], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  const fileDate = new Date().toISOString().slice(0, 10);

  link.href = url;
  link.download = `canon-${fileDate}.txt`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

function fillExampleSources() {
  state.sources = EXAMPLE_SOURCES.map((item) => createSource(item));
  state.settings.irmosSourceUid = state.sources[0].uid;
  state.outputText = "";
  elements.output.value = "";
  elements.outputMeta.textContent = "";
  setGlobalStatus("Подставил пример ссылок. Теперь можно нажать «Собрать канон».");
  renderAll();
}

function clearCache() {
  state.cache = {};
  saveCache();
  state.sources.forEach((source) => {
    source.resolvedTitle = "";
    source.status = { type: "", message: "" };
  });
  setGlobalStatus("Кеш очищен. При следующей сборке каноны будут считаны заново.");
  renderAll();
}

function bindStaticEvents() {
  document.getElementById("add-source").addEventListener("click", () => {
    state.sources.push(createSource());
    renderAll();
  });

  document.getElementById("fill-example").addEventListener("click", fillExampleSources);
  document.getElementById("clear-cache").addEventListener("click", clearCache);
  document.getElementById("generate-output").addEventListener("click", generateOutput);
  document.getElementById("copy-output").addEventListener("click", copyOutput);
  document.getElementById("download-output").addEventListener("click", downloadOutput);

  elements.includeIrmos.addEventListener("change", (event) => {
    state.settings.includeIrmos = event.target.checked;
    saveComposer();
  });

  elements.includeKatavasia.addEventListener("change", (event) => {
    state.settings.includeKatavasia = event.target.checked;
    saveComposer();
  });

  elements.showLabels.addEventListener("change", (event) => {
    state.settings.showLabels = event.target.checked;
    saveComposer();
  });

  elements.repeatRefrains.addEventListener("change", (event) => {
    state.settings.repeatRefrains = event.target.checked;
    saveComposer();
  });

  elements.irmosSource.addEventListener("change", (event) => {
    state.settings.irmosSourceUid = event.target.value;
    saveComposer();
  });
}

function init() {
  loadComposer();
  loadCache();
  hydrateSourceTitlesFromCache();
  bindStaticEvents();
  renderAll();
  setGlobalStatus("Вставьте ссылки на каноны и нажмите «Собрать канон».");
}

init();
