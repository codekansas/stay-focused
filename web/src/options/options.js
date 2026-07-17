import { CATEGORIES } from "../shared/categories.js";
import { MAX_CUSTOM_DOMAINS, SETTINGS_KEY, SHARED_CONFIG_KEY } from "../shared/constants.js";
import { normalizeDomain } from "../shared/domains.js";
import {
  invalidateConfigCache,
  loadSettings,
  patchSettings,
} from "../shared/storage.js";

const blockingEnabledInput = document.querySelector("#blocking-enabled");
const blockingLabel = document.querySelector("#blocking-label");
const domainForm = document.querySelector("#domain-form");
const domainInput = document.querySelector("#domain-input");
const domainList = document.querySelector("#domain-list");
const emptySites = document.querySelector("#empty-sites");
const formError = document.querySelector("#form-error");
const siteCount = document.querySelector("#site-count");
const categoryCount = document.querySelector("#category-count");
const categoryList = document.querySelector("#category-list");
const saveStatus = document.querySelector("#save-status");

let settings = await loadSettings();
let statusTimerId = null;
let persistQueue = Promise.resolve();

const setStatus = (message) => {
  saveStatus.textContent = message;
  window.clearTimeout(statusTimerId);
  statusTimerId = window.setTimeout(() => {
    saveStatus.textContent = "Ready";
  }, 1_800);
};

const persist = (settingsPatch) => {
  const snapshot = structuredClone(settingsPatch);
  persistQueue = persistQueue
    .catch(() => undefined)
    .then(() => patchSettings(snapshot))
    .then(
      () => setStatus("Saved"),
      () => setStatus("Save failed"),
    );
  return persistQueue;
};

const renderDomains = () => {
  domainList.replaceChildren();
  settings.domains.forEach((domain, idx) => {
    const item = document.createElement("li");
    item.className = "domain-item";

    const number = document.createElement("span");
    number.className = "domain-item__index";
    number.textContent = String(idx + 1).padStart(2, "0");

    const name = document.createElement("span");
    name.className = "domain-item__name";
    name.textContent = domain;
    name.title = domain;

    const removeButton = document.createElement("button");
    removeButton.className = "icon-button";
    removeButton.type = "button";
    removeButton.dataset.domain = domain;
    removeButton.title = `Remove ${domain}`;
    removeButton.setAttribute("aria-label", `Remove ${domain}`);
    removeButton.textContent = "×";

    item.append(number, name, removeButton);
    domainList.append(item);
  });

  emptySites.hidden = settings.domains.length > 0;
  siteCount.value = String(settings.domains.length).padStart(2, "0");
  siteCount.textContent = siteCount.value;
};

const renderCategories = () => {
  categoryList.replaceChildren();
  CATEGORIES.forEach((category, idx) => {
    const label = document.createElement("label");
    label.className = "category-row";
    label.htmlFor = `category-${category.id}`;

    const number = document.createElement("span");
    number.className = "category-row__index";
    number.textContent = String(idx + 1).padStart(2, "0");

    const copy = document.createElement("span");
    copy.className = "category-row__copy";
    const name = document.createElement("span");
    name.className = "category-row__name";
    name.textContent = category.label;
    const description = document.createElement("span");
    description.className = "category-row__description";
    description.textContent = category.description;
    const size = document.createElement("span");
    size.className = "category-row__size";
    size.textContent = `${category.domainCount.toLocaleString()} domains`;
    copy.append(name, description, size);

    const input = document.createElement("input");
    input.id = `category-${category.id}`;
    input.type = "checkbox";
    input.dataset.categoryId = category.id;
    input.checked = settings.categoryIds.includes(category.id);
    const check = document.createElement("span");
    check.className = "category-row__check";
    check.setAttribute("aria-hidden", "true");

    const control = document.createElement("span");
    control.className = "category-row__control";
    control.append(input, check);
    label.append(number, copy, control);
    categoryList.append(label);
  });

  categoryCount.value = String(settings.categoryIds.length).padStart(2, "0");
  categoryCount.textContent = categoryCount.value;
};

const renderMasterState = () => {
  blockingEnabledInput.checked = settings.blockingEnabled;
  blockingLabel.textContent = settings.blockingEnabled ? "Active" : "Inactive";
};

domainForm.addEventListener("submit", (event) => {
  event.preventDefault();
  formError.textContent = "";
  try {
    const domain = normalizeDomain(domainInput.value);
    if (settings.domains.includes(domain)) {
      throw new TypeError(`${domain} is already blocked.`);
    }
    if (settings.domains.length >= MAX_CUSTOM_DOMAINS) {
      throw new TypeError(`The ${MAX_CUSTOM_DOMAINS}-domain limit has been reached.`);
    }
    settings = { ...settings, domains: [...settings.domains, domain] };
    domainInput.value = "";
    renderDomains();
    void persist({ domains: settings.domains });
  } catch (error) {
    formError.textContent = error.message;
    domainInput.focus();
  }
});

domainInput.addEventListener("input", () => {
  formError.textContent = "";
});

domainList.addEventListener("click", (event) => {
  const button = event.target.closest("button[data-domain]");
  if (!button) {
    return;
  }
  settings = {
    ...settings,
    domains: settings.domains.filter((domain) => domain !== button.dataset.domain),
  };
  renderDomains();
  void persist({ domains: settings.domains });
});

categoryList.addEventListener("change", (event) => {
  const input = event.target.closest("input[data-category-id]");
  if (!input) {
    return;
  }
  const categoryIds = input.checked
    ? [...settings.categoryIds, input.dataset.categoryId]
    : settings.categoryIds.filter((categoryId) => categoryId !== input.dataset.categoryId);
  settings = { ...settings, categoryIds };
  renderCategories();
  void persist({ categoryIds: settings.categoryIds });
});

blockingEnabledInput.addEventListener("change", () => {
  settings = { ...settings, blockingEnabled: blockingEnabledInput.checked };
  renderMasterState();
  void persist({ blockingEnabled: settings.blockingEnabled });
});

let refreshQueued = false;
chrome.storage.onChanged.addListener((changes, areaName) => {
  if (
    areaName !== "local" ||
    (!changes[SETTINGS_KEY] && !changes[SHARED_CONFIG_KEY]) ||
    refreshQueued
  ) {
    return;
  }
  invalidateConfigCache();
  refreshQueued = true;
  void persistQueue
    .catch(() => undefined)
    .then(() => loadSettings())
    .then((nextSettings) => {
      settings = nextSettings;
      renderMasterState();
      renderDomains();
      renderCategories();
    })
    .catch(() => setStatus("Sync failed"))
    .finally(() => {
      refreshQueued = false;
    });
});

renderMasterState();
renderDomains();
renderCategories();
