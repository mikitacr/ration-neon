"use strict";

import { createClient } from "./neon-client.js";
import { neonConfig } from "./config.js";
const model = window.nutritionModel;
const { nutrients, meals, bases, format, number, referenceGrams, basisLabel, portion, summarize, dateKey, dateFrom, shiftDay, weekOf } = model;
const view = document.querySelector("#view");
const modal = document.querySelector("#modal");
const modalContent = document.querySelector("#modal-content");
const notice = document.querySelector("#notice");
const neon = createClient(neonConfig);
const accountChannel = typeof BroadcastChannel === "function" ? new BroadcastChannel("ration-neon-account") : null;
let sessionListener;
async function readAccount() {
  const { data, error } = await neon.auth.getSession();
  if (error) throw error;
  sessionListener(data?.session ? data.user : null);
}
async function updateAccount() {
  await readAccount();
  accountChannel?.postMessage("session");
}
const client = {
  from: table => neon.from(table),
  rpc: name => neon.rpc(name),
  onSessionChange(listener) {
    sessionListener = listener;
    void readAccount().catch(() => listener(null));
    accountChannel?.addEventListener("message", () => void readAccount().catch(() => {}));
  }
};
const pages = { diary: "Дневник", products: "Продукты", account: "Аккаунт" };
const fullDate = new Intl.DateTimeFormat("ru", { day: "numeric", month: "long", year: "numeric" });
const displayDate = new Intl.DateTimeFormat("ru", { weekday: "long", day: "numeric", month: "long" });
const shortDate = new Intl.DateTimeFormat("ru", { day: "numeric", month: "short" });
const weekday = new Intl.DateTimeFormat("ru", { weekday: "short" });
const alphabet = new Intl.Collator("ru");
const seed = Object.fromEntries(window.nutritionCatalog.map(product => [product.id, product]));
const localKey = "settings:goals";
const defaults = { kcal: 2600, protein: 140, fat: 80, carbs: 330 };
let records = {};
let page = "diary";
let selected = dateKey();
let query = "";
let authMode = "signin";
let accountNote = "";
let authEmail = "";
let noticeTimer;
let editingEntry = null;
let entryProduct = null;
let draft = null;

const store = createNutritionStore({ storage: localStorage, client, onChange: refresh, onStatus: renderStatus });
const icon = name => `<svg aria-hidden="true"><use href="#i-${name}"/></svg>`;
const esc = value => String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]));
const keyFor = (type, id) => `${type}:${id}`;
const option = (value, label, active) => `<option value="${esc(value)}"${active ? " selected" : ""}>${esc(label)}</option>`;
const button = (action, label, classes = "button", extra = "") => `<button type="button" class="${classes}" data-action="${action}" ${extra}>${label}</button>`;

function refresh(sessionChanged = false) {
  records = store.records();
  if (sessionChanged && modal.open) modal.close();
  renderStatus();
  // Avoid replacing a form while the user is entering credentials.
  if (page === "account" && !sessionChanged && view.querySelector("form")?.contains(document.activeElement)) return;
  if (page === "products" && view.querySelector("#catalog-search")) {
    renderCatalog();
    return;
  }
  render();
}

function renderStatus() {
  const { profile } = store;
  const label = profile.user ? (profile.status === "Синхронизировано" ? "В облаке" : "Аккаунт") : "Локальный режим";
  document.querySelector("#sidebar-status").textContent = profile.user?.email || label;
  document.querySelector("#topbar-status").textContent = label;
  const link = document.querySelector(".session-link");
  link.title = profile.status;
  link.classList.toggle("connected", profile.status === "Синхронизировано");
  const message = view.querySelector("#sync-status");
  if (message) message.textContent = profile.status;
}

function catalog() {
  const products = { ...seed };
  for (const [id, payload] of Object.entries(records)) {
    if (id.startsWith("product:") && payload) products[id.slice(8)] = withSourceNutrition(payload);
  }
  return products;
}

function withSourceNutrition(product) {
  const source = Object.hasOwn(seed, product.id) ? seed[product.id] : null;
  if (!source || product.catalogVersion >= source.catalogVersion) return product;
  const sourceByVolume = source.basis === "volume";
  if (sourceByVolume && product.basis !== "volume") return product;
  const amount = sourceByVolume ? product.basisMl : referenceGrams(product);
  if (!amount) return product;
  const ratio = amount / (sourceByVolume ? source.basisMl : referenceGrams(source));
  const values = { ...product.values };
  for (const { key } of nutrients) {
    const value = source.values[key];
    if (value !== null && Number.isFinite(value * ratio)) values[key] ??= value * ratio;
  }
  return { ...product, values };
}

function entryWithSourceNutrition(entry) {
  const product = withSourceNutrition(entry.product);
  if (product === entry.product) return entry;
  try {
    const { totals: calculated } = portion(product, entry.amount, entry.unit);
    const totals = { ...entry.totals };
    for (const { key } of nutrients) totals[key] ??= calculated[key];
    return { ...entry, product, totals };
  } catch {
    return entry;
  }
}

function entries() {
  return Object.entries(records)
    .filter(([id, payload]) => id.startsWith("entry:") && payload)
    .map(([, payload]) => entryWithSourceNutrition(payload))
    .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
}

function render() {
  const requested = location.hash.slice(1);
  page = Object.hasOwn(pages, requested) ? requested : "diary";
  document.querySelector("#breadcrumb").textContent = pages[page];
  for (const link of document.querySelectorAll("[data-page]")) {
    if (link.dataset.page === page) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  if (page === "diary") renderDiary();
  if (page === "products") renderProducts();
  if (page === "account") renderAccount();
}

function nutrientNumber({ value, partial }) {
  return `${partial && value != null ? "≥ " : ""}${format(value)}`;
}

function dayTitle(key) {
  if (key === dateKey()) return "Сегодня";
  if (key === shiftDay(dateKey(), -1)) return "Вчера";
  return displayDate.format(dateFrom(key)).split(",")[0];
}

function dailySummary(dayEntries, goals) {
  const total = summarize(dayEntries);
  const target = goals.kcal;
  const amount = total.kcal.value;
  const progress = target && amount !== null ? Math.min(1, amount / target) : 0;
  const balance = target && amount !== null && !total.kcal.partial ? target - amount : null;
  return `<section class="panel summary" aria-labelledby="summary-title">
    <div class="panel-heading"><h2 id="summary-title">Сводка дня</h2>${button("goals", `${icon("settings")} Цели`, "button subtle small")}</div>
    <div class="energy">
      <div class="gauge" aria-hidden="true">
        <svg viewBox="0 0 128 128"><circle class="gauge-track" cx="64" cy="64" r="55"/><circle class="gauge-fill" cx="64" cy="64" r="55" pathLength="100" stroke-dasharray="${progress * 100} 100" transform="rotate(-90 64 64)"/></svg>
        <span>${target && amount !== null ? `${format(Math.round(amount / target * 100))}%` : "—"}</span>
      </div>
      <div class="energy-text"><span class="muted">Съедено за день</span><div class="calories">${nutrientNumber(total.kcal)} <small>ккал</small></div>
        <div class="muted">${target ? `из ${format(target)} ккал ориентира` : "Дневной ориентир не задан"}</div>
      </div>
    </div>
    <div class="macros">${nutrients.slice(1).map(({ key, label }) => {
      const { value } = total[key];
      const goal = goals[key];
      const width = goal && value !== null ? Math.min(100, 100 * value / goal) : 0;
      return `<div class="macro"><span class="muted">${label}</span><strong>${nutrientNumber(total[key])}<small>${goal ? ` / ${format(goal)} г` : " г"}</small></strong><div class="meter" aria-hidden="true"><span style="width:${width}%"></span></div></div>`;
    }).join("")}</div>
    ${balance !== null ? `<div class="summary-foot"><span class="status-dot"></span>${balance < 0 ? `На ${format(-balance)} ккал выше ориентира` : `До ориентира ${format(balance)} ккал`}</div>` : ""}
    ${Object.values(total).some(value => value.partial) ? '<p class="panel-note">— означает, что данных нет. Знак ≥ показывает сумму известных значений.</p>' : ""}
  </section>`;
}

function weekPanel(all, goals) {
  const days = weekOf(selected);
  const values = days.map(key => {
    const items = all.filter(entry => entry.date === key);
    return { key, count: items.length, ...summarize(items).kcal };
  });
  const max = Math.max(goals.kcal || 0, ...values.map(day => day.value ?? 0), 1);
  const weekCount = values.filter(day => day.count).length;
  return `<section class="panel week-panel" aria-labelledby="week-title">
    <div class="panel-heading"><h2 id="week-title">Неделя</h2><div class="stepper">
      ${button("week-prev", icon("left"), "icon-button", 'aria-label="Предыдущая неделя"')}
      ${button("week-next", icon("right"), "icon-button", 'aria-label="Следующая неделя"')}
    </div></div>
    <p class="week-range muted">${shortDate.format(dateFrom(days[0]))} — ${shortDate.format(dateFrom(days.at(-1)))}</p>
    <div class="week-chart">${values.map(day => {
      const active = day.key === selected;
      const date = dateFrom(day.key);
      const label = `${fullDate.format(date)}${day.count ? `, ${nutrientNumber(day)} ккал` : ", нет записей"}`;
      return button("day", `<span class="weekday">${weekday.format(date)}</span><span class="chart-track" aria-hidden="true"><span style="height:${day.count && day.value !== null ? Math.max(4, day.value / max * 100) : 0}%"></span></span><span class="day-number">${date.getDate()}</span>`, `chart-day${active ? " active" : ""}`, `data-date="${day.key}" aria-pressed="${active}" aria-label="${esc(label)}"`);
    }).join("")}</div>
    <div class="week-foot"><span>Дней с записями</span><strong>${weekCount} из 7</strong></div>
  </section>`;
}

function quantityLabel(entry) {
  const unit = { g: "г", kg: "кг", ml: "мл", unit: entry.product.unitLabel || "шт." }[entry.unit];
  return `${format(entry.amount)} ${unit}${entry.unit === "unit" && entry.grams != null ? ` · ${format(entry.grams)} г` : ""}`;
}

function mealPanel(meal, dayEntries) {
  const items = dayEntries.filter(entry => entry.meal === meal.key);
  return `<section class="panel meal-card">
    <div class="meal-head"><span class="meal-icon">${icon(meal.icon)}</span>
      <div class="meal-name"><h3>${meal.label}</h3><span class="muted">${meal.time}</span></div>
      <span class="meal-kcal">${nutrientNumber(summarize(items).kcal)} <small>ккал</small></span>
      ${button("entry", icon("plus"), "icon-button meal-add", `data-meal="${meal.key}" aria-label="Добавить продукт · ${meal.label} ${meal.time}"`)}
    </div>
    ${items.length ? `<ul class="meal-items">${items.map(entry => `<li><button class="meal-item" type="button" data-action="edit-entry" data-id="${esc(entry.id)}"><span><strong>${esc(entry.product.name)}</strong><small>${esc(quantityLabel(entry))}</small></span><span class="item-energy">${format(entry.totals.kcal)} <small>ккал</small></span>${icon("edit")}</button></li>`).join("")}</ul>` : ""}
    <div class="meal-footer">
      ${items.length ? "" : '<span class="muted">Пока без записей</span>'}
      ${button("meal-plan", "Из рациона", "button subtle small", `data-meal="${meal.key}" aria-label="Из рациона · ${meal.label} ${meal.time}"`)}
    </div>
  </section>`;
}

function renderDiary() {
  const all = entries();
  const dayEntries = all.filter(entry => entry.date === selected);
  const goals = records[localKey] || defaults;
  view.innerHTML = `<div class="page-head">
    <div><h1>Дневник питания</h1><p class="page-date">${esc(dayTitle(selected))}, ${fullDate.format(dateFrom(selected))}</p></div>
    <div class="page-actions">
      ${button("plan", `${icon("book")} Из рациона`, "button")}
      ${button("entry", `${icon("plus")} Добавить продукт`, "button primary")}
    </div>
  </div>
  <div class="day-toolbar"><div class="date-control">
    ${button("day-prev", icon("left"), "icon-button", 'aria-label="Предыдущий день"')}
    <label class="date-picker">${icon("calendar")}<input type="date" id="selected-date" value="${selected}" aria-label="Дата дневника"></label>
    ${button("day-next", icon("right"), "icon-button", 'aria-label="Следующий день"')}
  </div>${selected !== dateKey() ? button("today", "Сегодня", "button subtle small") : ""}</div>
  <div class="overview">${dailySummary(dayEntries, goals)}${weekPanel(all, goals)}</div>
  <div class="section-head"><h2>Приёмы пищи</h2><span class="muted">${dayEntries.length} ${plural(dayEntries.length, ["запись", "записи", "записей"])}</span></div>
  <div class="meal-list">${meals.map(meal => mealPanel(meal, dayEntries)).join("")}</div>`;
}

function plural(value, forms) {
  const last = value % 10;
  return forms[value % 100 >= 11 && value % 100 <= 14 ? 2 : last === 1 ? 0 : last >= 2 && last <= 4 ? 1 : 2];
}

function renderProducts() {
  view.innerHTML = `<div class="page-head"><div><h1>Продукты</h1><p class="muted" id="product-count"></p></div>
    <div class="page-actions">${button("product", `${icon("plus")} Новый продукт`, "button primary")}</div></div>
    <label class="search">${icon("search")}<input type="search" id="catalog-search" value="${esc(query)}" placeholder="Поиск по названию" aria-label="Поиск по названию"></label>
    <div id="catalog-items" class="catalog-list"></div>`;
  renderCatalog();
}

function renderCatalog() {
  const products = Object.values(catalog()).sort((a, b) => alphabet.compare(a.name, b.name));
  const visible = products.filter(product => product.name.toLowerCase().includes(query.trim().toLowerCase()));
  document.querySelector("#product-count").textContent = `${products.length} ${plural(products.length, ["продукт", "продукта", "продуктов"])} в каталоге`;
  document.querySelector("#catalog-items").innerHTML = visible.length ? visible.map(product => `<button type="button" class="panel catalog-card" data-action="product" data-id="${esc(product.id)}">
    <span class="catalog-info"><strong>${esc(product.name)}</strong><small>${esc(basisLabel(product))}</small></span>
    <span class="catalog-value"><strong>${format(product.values.kcal)}</strong><small>ккал</small></span>
    <span class="catalog-value"><strong>${format(product.values.protein)}</strong><small>белки</small></span>
    <span class="catalog-value"><strong>${format(product.values.fat)}</strong><small>жиры</small></span>
    <span class="catalog-value"><strong>${format(product.values.carbs)}</strong><small>углеводы</small></span>
    <span class="catalog-edit">${icon("edit")}</span></button>`).join("") : '<p class="panel empty">Продукты не найдены.</p>';
}

function openDialog(title, body) {
  modalContent.innerHTML = `<h2 id="modal-title">${title}</h2>${body}`;
  if (!modal.open) modal.showModal();
}

function decimal(label, name, value = null, attributes = "") {
  return `<label class="field">${label}<input type="text" inputmode="decimal" name="${name}" value="${esc(value == null ? "" : String(value).replace(".", ","))}" placeholder="—" ${attributes}></label>`;
}

function productDialog(id, returnToDraft = false) {
  const product = (id && catalog()[id]) || {
    name: "", basis: "100g", unitLabel: "шт.", values: {}
  };
  openDialog(id ? "Настроить продукт" : "Новый продукт", `<form data-form="product" data-id="${esc(id)}" data-return="${returnToDraft}">
    <label class="field">Название<input name="name" required maxlength="120" value="${esc(product.name)}" autofocus></label>
    <label class="field">Основа для расчёта<select name="basis">${Object.entries(bases).map(([basis, label]) => option(basis, label, product.basis === basis)).join("")}</select></label>
    <div class="form-grid">
      <div data-bases="custom volume">${decimal("Вес основы, г", "basisGrams", product.basisGrams)}</div>
      <div data-bases="volume">${decimal("Объём основы, мл", "basisMl", product.basisMl)}</div>
      <div data-bases="100g kg custom unit">${decimal("Вес 1 единицы, г", "unitGrams", product.unitGrams)}</div>
      <div data-bases="100g kg custom unit"><label class="field">Название единицы<input name="unitLabel" maxlength="24" value="${esc(product.unitLabel || "шт.")}" placeholder="шт., кусок, пакет"></label></div>
      <div>${decimal("Обычная порция, г", "servingGrams", product.servingGrams)}</div>
      <div data-bases="volume">${decimal("Обычная порция, мл", "servingMl", product.servingMl)}</div>
    </div>
    <p class="form-hint" id="basis-help"></p>
    <div class="form-grid">${nutrients.map(({ key, label, unit }) => decimal(`${label}, ${unit}`, key, product.values[key])).join("")}</div>
    <p class="form-hint">Оставьте неизвестные значения пустыми.</p>
    <p class="form-error" role="alert"></p>
    <div class="dialog-actions">${button("close", returnToDraft ? "К порциям" : "Отмена")}<button class="button primary" type="submit">Сохранить</button></div>
  </form>`);
  updateBasis(modalContent.querySelector("form"));
}

function updateBasis(form) {
  const basis = form.elements.basis.value;
  for (const row of form.querySelectorAll("[data-bases]")) {
    row.hidden = !row.dataset.bases.split(" ").includes(basis);
  }
  const messages = {
    custom: "Введите вес, для которого указано КБЖУ.",
    unit: "Введите КБЖУ на одну единицу. Вес единицы нужен, чтобы считать по граммам.",
    volume: "Введите КБЖУ на указанный объём. Вес этого объёма нужен для пересчёта по граммам."
  };
  const hint = form.querySelector("#basis-help");
  hint.textContent = messages[basis] || "";
  hint.hidden = !messages[basis];
}

function nextMeal() {
  const clock = new Date();
  const minute = clock.getHours() * 60 + clock.getMinutes();
  return meals.findLast(meal => {
    const [hour, mins] = meal.time.split(":").map(Number);
    return hour * 60 + mins <= minute;
  })?.key || meals[0].key;
}

function mealOptions(activeMeal) {
  return meals.map(item => option(item.key, `${item.label} · ${item.time}`, activeMeal === item.key)).join("");
}

function entryDialog(id) {
  const saved = records[keyFor("entry", id)];
  if (!saved) return;
  editingEntry = entryWithSourceNutrition(saved);
  const products = Object.values(catalog()).sort((a, b) => alphabet.compare(a.name, b.name));
  entryProduct = editingEntry.product;
  openDialog("Порция", `<form data-form="entry">
    <label class="field">Приём пищи<select name="meal">${mealOptions(editingEntry.meal)}</select></label>
    <label class="field">Найти продукт<input type="search" id="entry-search" placeholder="Введите название" aria-label="Найти продукт"></label>
    <label class="field">Продукт<select name="product" required>${products.map(product => option(product.id, product.name, product.id === entryProduct.id)).join("")}</select></label>
    <div class="form-grid portion-fields">${decimal("Количество", "amount", editingEntry.amount)}
      <label class="field">Единица<select name="unit"></select></label>
    </div>
    <div class="portion-preview" id="portion-preview" aria-live="polite"></div>
    <p class="form-error" role="alert"></p>
    <div class="dialog-actions">${button("remove-entry", "Удалить", "button subtle danger")}<button class="button primary" type="submit">Сохранить</button></div>
  </form>`);
  updateUnits(modalContent.querySelector("form"), editingEntry.unit, true);
}

function unitOptions(product, preferred, compact = false) {
  const units = [];
  if (!["unit", "volume"].includes(product.basis) || product.unitGrams || product.basisGrams) {
    units.push(["g", compact ? "г" : "граммы"], ["kg", compact ? "кг" : "килограммы"]);
  }
  if (product.basis === "unit" || product.unitGrams) units.push(["unit", product.unitLabel || "шт."]);
  if (product.basis === "volume") units.push(["ml", compact ? "мл" : "миллилитры"]);
  return units.map(([id, name]) => option(id, name, preferred === id)).join("");
}

function defaultUnit(product) {
  if (product.servingGrams && referenceGrams(product)) return "g";
  if (product.basis === "volume") return "ml";
  return product.basis === "unit" ? "unit" : "g";
}

function updateUnits(form, previousUnit, keepAmount = false) {
  form.elements.unit.innerHTML = unitOptions(entryProduct, previousUnit || defaultUnit(entryProduct));
  if (!keepAmount) form.elements.amount.value = defaultPortion(product, form.elements.unit.value);
  previewPortion(form);
}

function defaultPortion(product, unit) {
  if (!product) return "";
  if (unit === "unit") return "1";
  if (unit === "ml") return product.servingMl || product.basisMl || "";
  const grams = product.servingGrams || product.basisGrams || product.unitGrams;
  return grams ? (unit === "kg" ? grams / 1000 : grams) : "";
}

function startDraft(meal, standard = false) {
  draft = {
    date: selected, meal: meal || (selected === dateKey() ? nextMeal() : meals[0].key),
    query: "", items: new Map()
  };
  draftDialog();
  if (standard) addStandardMeal();
}

function draftDialog() {
  openDialog("Добавить в дневник", `<form data-form="draft">
    <div class="draft-meal">
      <label class="field">Приём пищи<select name="meal">${mealOptions(draft.meal)}</select></label>
      ${button("draft-plan", `${icon("book")} Стандартный приём`, "button")}
    </div>
    <div class="draft-catalog-head">
      <label class="search">${icon("search")}<input type="search" id="draft-search" value="${esc(draft.query)}" placeholder="Найти продукт" aria-label="Найти продукт"></label>
      ${button("draft-product", `${icon("plus")} Новый продукт`, "button subtle small")}
    </div>
    <div class="draft-catalog" id="draft-catalog" aria-label="Продукты в каталоге"></div>
    <div class="draft-selected" id="draft-selected"></div>
    <div class="draft-footer">
      <p class="form-error" role="alert"></p>
      <div class="dialog-actions">
        <p id="draft-total" class="muted" role="status"></p>
        ${button("close", "Отмена")}
        <button class="button primary" type="submit">Готово</button>
      </div>
    </div>
  </form>`);
  renderDraftCatalog();
  renderDraftItems();
}

function renderDraftCatalog(focusId) {
  const list = modalContent.querySelector("#draft-catalog");
  const top = list.scrollTop;
  const search = draft.query.trim().toLowerCase();
  const products = Object.values(catalog()).filter(product => product.name.toLowerCase().includes(search))
    .sort((a, b) => alphabet.compare(a.name, b.name));
  list.innerHTML = products.map(product => {
    const added = draft.items.has(product.id);
    return button("draft-add", `<span>${esc(product.name)}</span><span class="draft-icon">${icon(added ? "check" : "plus")}</span>`,
      "draft-choice", `data-id="${esc(product.id)}" aria-label="${added ? "Изменить порцию" : "Добавить"} · ${esc(product.name)}"`);
  }).join("") || '<p class="draft-empty muted">Продукты не найдены.</p>';
  list.scrollTop = top;
  if (focusId) {
    [...list.querySelectorAll("button")].find(control => control.dataset.id === focusId)?.focus({ preventScroll: true });
  }
}

function renderDraftItems() {
  const items = [...draft.items.values()];
  modalContent.querySelector("#draft-selected").innerHTML = items.length ? `
    <h3>Выбранные продукты</h3>
    <ul class="draft-items">${items.map(({ product, amount, unit }) => `<li class="draft-item" data-id="${esc(product.id)}">
      <span class="draft-item-name"><strong>${esc(product.name)}</strong><small class="muted" data-portion-kcal></small></span>
      ${decimal("Количество", "amount", amount, `aria-label="Количество · ${esc(product.name)}"`)}
      <label class="field">Единица<select name="unit" aria-label="Единица · ${esc(product.name)}">${unitOptions(product, unit, true)}</select></label>
      ${button("draft-remove", icon("close"), "icon-button", `aria-label="Убрать · ${esc(product.name)}"`)}
    </li>`).join("")}</ul>` : '<p class="draft-empty muted">Выберите продукты из списка или добавьте стандартный приём.</p>';
  modalContent.querySelector('[data-form="draft"] [type="submit"]').disabled = !items.length;
  renderDraftTotal();
}

function draftAmount(item) {
  const amount = number(item.amount, { positive: true });
  if (amount === null) throw new Error("Укажите количество.");
  return amount;
}

function renderDraftTotal() {
  const portions = [];
  for (const row of modalContent.querySelectorAll(".draft-item")) {
    const label = row.querySelector("[data-portion-kcal]");
    try {
      const item = draft.items.get(row.dataset.id);
      const current = portion(item.product, draftAmount(item), item.unit);
      portions.push(current);
      label.textContent = current.totals.kcal === null ? "Калории не указаны" : `${format(current.totals.kcal)} ккал`;
    } catch {
      label.textContent = "Укажите количество";
    }
  }
  const count = draft.items.size;
  const total = summarize(portions).kcal;
  modalContent.querySelector("#draft-total").textContent = count
    ? `${count} ${plural(count, ["порция", "порции", "порций"])}${portions.length === count ? ` · ${nutrientNumber(total)} ккал` : ""}`
    : "";
}

function addDraftProduct(product, keepFocus = false) {
  if (draft.items.has(product.id)) {
    [...modalContent.querySelectorAll(".draft-item")].find(row => row.dataset.id === product.id)
      ?.querySelector('input[name="amount"]').focus();
    return;
  }
  const unit = defaultUnit(product);
  draft.items.set(product.id, { product, unit, amount: defaultPortion(product, unit) });
  renderDraftItems();
  renderDraftCatalog(keepFocus ? product.id : undefined);
}

function addStandardMeal() {
  const form = modalContent.querySelector('[data-form="draft"]');
  const errorOutput = form.querySelector(".form-error");
  errorOutput.textContent = "";
  try {
    for (const item of standardPortions(draft.meal, catalog())) {
      if (!draft.items.has(item.product.id)) draft.items.set(item.product.id, item);
    }
    renderDraftItems();
    renderDraftCatalog();
  } catch (error) {
    errorOutput.textContent = error.message;
  }
}

function previewPortion(form) {
  const out = form.querySelector("#portion-preview");
  try {
    const amount = number(form.elements.amount.value, { positive: true });
    const unit = form.elements.unit.value;
    if (!entryProduct || amount === null) {
      out.textContent = "КБЖУ появятся после выбора продукта и количества.";
      return;
    }
    const { totals, grams } = entryPortion(entryProduct, amount, unit, editingEntry);
    out.innerHTML = nutrients.map(({ key, label, unit }) => `<span><small>${label}</small><strong>${format(totals[key])} ${unit}</strong></span>`).join("")
      + (grams !== null && ["unit", "ml"].includes(unit) ? `<small class="converted-weight">${format(grams)} г</small>` : "");
  } catch (error) {
    out.textContent = error.message;
  }
}

function entryPortion(product, amount, unit, previous) {
  if (previous?.product === product && previous.amount === amount && previous.unit === unit) {
    return { grams: previous.grams, totals: previous.totals };
  }
  return portion(product, amount, unit);
}

function goalsDialog() {
  const goals = records[localKey] || defaults;
  openDialog("Дневные ориентиры", `<form data-form="goals"><div class="form-grid">
    ${nutrients.map(({ key, label, unit }) => decimal(`${label}, ${unit}`, key, goals[key])).join("")}
    </div><p class="form-hint">Оставьте поле пустым, если для этого показателя нет ориентира.</p>
    <p class="form-error" role="alert"></p><div class="dialog-actions">${button("close", "Отмена")}<button class="button primary" type="submit">Сохранить</button></div></form>`);
}

function planDialog() {
  openDialog("Добавить продукты из рациона", `<form data-form="plan">
    <p class="dialog-description">Порции добавятся в дневник за ${fullDate.format(dateFrom(selected))}.</p>
    <label class="field">Гарнир для обеда и ужина<select name="side">
      ${option("rice", "Рис", true)}${option("buckwheat", "Гречка")}${option("pasta", "Макароны")}
    </select></label>
    <div class="plan-meals">${meals.map(meal => `<label><input type="checkbox" name="meal" value="${meal.key}" checked><span>${meal.time}</span>${meal.label}</label>`).join("")}</div>
    <p class="form-hint">Если вы уже добавили эти порции, снимите отметку с соответствующего приёма пищи.</p>
    <p class="form-error" role="alert"></p><div class="dialog-actions">${button("close", "Отмена")}<button class="button primary" type="submit">Добавить в дневник</button></div>
  </form>`);
}

function renderAccount() {
  const { profile } = store;
  let content = '<p class="muted">Подключаем аккаунт…</p>';
  if (profile.user) {
    content = `<h2>${esc(profile.user.email || "Личный аккаунт")}</h2>
      <p class="muted" id="sync-status" role="status">${esc(profile.status)}</p>
      <div class="account-actions">${button("sync", "Синхронизировать")}${button("signout", "Выйти", "button subtle")}</div>
      ${store.guestRecords().length ? `<div class="guest-import"><p>В этом браузере есть записи, сделанные до входа.</p>${button("import-guest", "Добавить их в аккаунт")}</div>` : ""}`;
  } else if (profile.ready) {
    const reset = authMode === "reset";
    const register = authMode === "signup";
    const verify = authMode === "verify";
    const changePassword = authMode === "new-password";
    const title = { signin: "Войти", signup: "Создать аккаунт", verify: "Подтвердить почту", reset: "Сбросить пароль", "new-password": "Новый пароль" }[authMode];
    content = `<h2>${title}</h2>
      <p class="muted">${register ? "Используйте почту из исходного «Рациона», чтобы открыть скопированный дневник." : "Войдите с той же почтой, чтобы открыть дневник на другом устройстве."}</p>
      <form data-form="auth" data-mode="${authMode}">
        <label class="field">Почта<input type="email" name="email" required autocomplete="email" value="${esc(authEmail)}"></label>
        ${verify || changePassword ? '<label class="field">Код из письма<input name="otp" inputmode="numeric" autocomplete="one-time-code" required></label>' : ""}
        ${reset || verify ? "" : `<label class="field">Пароль<input type="password" name="password" required ${register || changePassword ? 'minlength="8"' : ""} autocomplete="${register || changePassword ? "new-password" : "current-password"}"></label>`}
        <p class="form-error" role="alert"></p>
        <button class="button primary" type="submit">${reset ? "Отправить код" : register ? "Зарегистрироваться" : title}</button>
      </form><div class="account-actions">
        ${authMode !== "signin" ? button("auth-mode", "Уже есть аккаунт", "button subtle small", 'data-mode="signin"') : ""}
        ${authMode === "signin" ? button("auth-mode", "Создать аккаунт", "button subtle small", 'data-mode="signup"') : ""}
        ${authMode === "signin" ? button("auth-mode", "Забыли пароль?", "button subtle small", 'data-mode="reset"') : ""}
      </div>`;
  }
  view.innerHTML = `<div class="page-head"><div><h1>Аккаунт</h1><p class="muted">Дневник на разных устройствах</p></div></div>
    <section class="panel account-panel">${content}<p class="account-note" role="status">${esc(accountNote)}</p></section>`;
}

function valuesFrom(data, positive = false) {
  return Object.fromEntries(nutrients.map(({ key }) => [key, number(data.get(key), { positive })]));
}

function saveProduct(form, data) {
  const id = form.dataset.id || store.newId();
  const name = data.get("name").trim();
  if (!name) throw new Error("Введите название продукта.");
  const basis = data.get("basis");
  const basisGrams = ["custom", "volume"].includes(basis) ? number(data.get("basisGrams"), { positive: true }) : null;
  const basisMl = basis === "volume" ? number(data.get("basisMl"), { positive: true }) : null;
  if ((basis === "custom" && !basisGrams) || (basis === "volume" && !basisMl)) throw new Error("Укажите размер основы для расчёта.");
  const product = {
    id, name, basis, basisGrams, basisMl,
    catalogVersion: seed[id]?.catalogVersion,
    unitGrams: basis === "volume" ? null : number(data.get("unitGrams"), { positive: true }),
    unitLabel: data.get("unitLabel").trim() || "шт.",
    servingGrams: number(data.get("servingGrams"), { positive: true }),
    servingMl: basis === "volume" ? number(data.get("servingMl"), { positive: true }) : null,
    values: valuesFrom(data)
  };
  store.put([{ id: keyFor("product", id), payload: product }]);
  if (form.dataset.return === "true") {
    draftDialog();
    addDraftProduct(product);
  } else modal.close();
  showNotice("Продукт сохранён");
}

function entryRecord(product, amount, unit, meal, { previous, date = selected, time = Date.now() } = {}) {
  const id = previous?.id || store.newId();
  return {
    id: keyFor("entry", id),
    payload: { id, date: previous?.date || date, createdAt: previous?.createdAt || time,
      meal, amount, unit, product, ...entryPortion(product, amount, unit, previous) }
  };
}

function saveEntry(data) {
  if (!entryProduct) throw new Error("Выберите продукт.");
  const amount = number(data.get("amount"), { positive: true });
  if (amount === null) throw new Error("Введите количество.");
  store.put([entryRecord(entryProduct, amount, data.get("unit"), data.get("meal"), { previous: editingEntry })]);
  modal.close();
  showNotice("Порция сохранена");
}

function saveDraft() {
  const items = [...draft.items.values()];
  if (!items.length) return;
  const time = Date.now();
  const changes = items.map((item, index) => {
    try {
      return entryRecord(item.product, draftAmount(item), item.unit, draft.meal, { date: draft.date, time: time + index });
    } catch (error) {
      throw new Error(`${item.product.name}. ${error.message}`);
    }
  });
  store.put(changes);
  modal.close();
  showNotice("Приём пищи сохранён");
}

function standardPortions(meal, products, side = "rice") {
  return window.nutritionPlan[meal].map(([id, amount, unit = "g"]) => {
    let product = products[id === "rice" ? side : id];
    if (unit === "unit" && !product.unitGrams && product.basis !== "unit") {
      product = { ...product, unitGrams: seed[id].unitGrams, unitLabel: seed[id].unitLabel };
    }
    if (unit === "ml" && product.basis !== "volume") {
      throw new Error(`Укажите основу в миллилитрах для продукта «${product.name}».`);
    }
    return { product, amount, unit };
  });
}

function savePlan(data) {
  const chosen = data.getAll("meal");
  if (!chosen.length) throw new Error("Выберите хотя бы один приём пищи.");
  const products = catalog();
  let time = Date.now();
  const changes = chosen.flatMap(meal => standardPortions(meal, products, data.get("side"))
    .map(({ product, amount, unit }) => entryRecord(product, amount, unit, meal, { time: time++ })));
  store.put(changes);
  modal.close();
  showNotice("Рацион добавлен в дневник");
}

function authError(error) {
  const messages = {
    INVALID_EMAIL_OR_PASSWORD: "Проверьте почту и пароль.",
    INVALID_OTP: "Проверьте код из письма.",
    OTP_EXPIRED: "Срок действия кода истёк. Запросите новый код.",
    PASSWORD_TOO_SHORT: "Пароль должен содержать не менее 8 символов.",
    USER_ALREADY_EXISTS: "Такой аккаунт уже есть. Войдите или сбросьте пароль.",
    USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL: "Такой аккаунт уже есть. Войдите или сбросьте пароль."
  };
  return messages[error?.code] || "Не удалось выполнить запрос. Попробуйте ещё раз.";
}

async function submitAuth(form, data) {
  const submit = form.querySelector("[type=submit]");
  submit.disabled = true;
  const mode = form.dataset.mode;
  const email = data.get("email")?.trim();
  const password = data.get("password");
  const otp = data.get("otp")?.trim();
  authEmail = email;
  let result;
  try {
    if (mode === "signin") result = await neon.auth.signIn.email({ email, password });
    if (mode === "signup") result = await neon.auth.signUp.email({ email, password, name: email.split("@")[0] });
    if (mode === "verify") result = await neon.auth.emailOtp.verifyEmail({ email, otp });
    if (mode === "reset") result = await neon.auth.forgetPassword.emailOtp({ email });
    if (mode === "new-password") result = await neon.auth.emailOtp.resetPassword({ email, otp, password });
    if (result.error) throw result.error;
    authMode = "signin";
    accountNote = "";
    if (mode === "signup") {
      authMode = "verify";
      accountNote = "Введите код из письма.";
    } else if (mode === "reset") {
      authMode = "new-password";
      accountNote = "Если аккаунт существует, на почту придёт код для сброса.";
    } else if (mode === "new-password") {
      accountNote = "Пароль обновлён. Войдите с новым паролем.";
    } else {
      await updateAccount();
      if (mode === "verify") accountNote = "Почта подтверждена.";
    }
    if (page === "account") renderAccount();
  } catch (error) {
    if (error?.code === "EMAIL_NOT_VERIFIED") {
      authMode = "verify";
      accountNote = "Введите код из письма.";
      renderAccount();
    } else form.querySelector(".form-error").textContent = authError(error);
  } finally {
    submit.disabled = false;
  }
}

function selectDay(key) {
  selected = key;
  renderDiary();
}

function showNotice(message) {
  clearTimeout(noticeTimer);
  notice.textContent = message;
  notice.classList.add("visible");
  noticeTimer = setTimeout(() => notice.classList.remove("visible"), 2600);
}

function returnToDraft() {
  if (modalContent.querySelector('[data-form="product"][data-return="true"]')) {
    draftDialog();
    return true;
  }
  return false;
}

modal.addEventListener("cancel", event => {
  if (returnToDraft()) event.preventDefault();
});
modal.addEventListener("close", () => { if (!modal.open) draft = null; });

document.addEventListener("click", async event => {
  const control = event.target.closest("[data-action]");
  if (!control) return;
  const { action, date, meal, id, mode } = control.dataset;
  if (action === "close" && !returnToDraft()) modal.close();
  if (action === "day") selectDay(date);
  if (action === "today") selectDay(dateKey());
  if (action === "day-prev") selectDay(shiftDay(selected, -1));
  if (action === "day-next") selectDay(shiftDay(selected, 1));
  if (action === "week-prev") selectDay(shiftDay(selected, -7));
  if (action === "week-next") selectDay(shiftDay(selected, 7));
  if (action === "goals") goalsDialog();
  if (action === "plan") planDialog();
  if (action === "entry") startDraft(meal);
  if (action === "meal-plan") startDraft(meal, true);
  if (action === "edit-entry") entryDialog(id);
  if (action === "product") productDialog(id);
  if (action === "draft-product") productDialog("", true);
  if (action === "draft-plan") addStandardMeal();
  if (action === "draft-add") addDraftProduct(catalog()[id], true);
  if (action === "draft-remove") {
    const productId = control.closest(".draft-item").dataset.id;
    draft.items.delete(productId);
    renderDraftItems();
    renderDraftCatalog(productId);
  }
  if (action === "remove-entry" && editingEntry && window.confirm("Удалить порцию из дневника?")) {
    try {
      store.put([{ id: keyFor("entry", editingEntry.id), payload: null }]);
      modal.close();
      showNotice("Порция удалена");
    } catch (error) {
      modalContent.querySelector(".form-error").textContent = error.message;
    }
  }
  if (action === "auth-mode") {
    authMode = mode;
    accountNote = "";
    renderAccount();
  }
  if (action === "sync") {
    control.disabled = true;
    await store.sync();
    control.disabled = false;
  }
  if (action === "signout") {
    control.disabled = true;
    try {
      const { error } = await neon.auth.signOut();
      if (error) throw error;
      accountNote = "";
      await updateAccount();
    } catch (error) {
      accountNote = authError(error);
      renderAccount();
    } finally {
      control.disabled = false;
    }
  }
  if (action === "import-guest") {
    try {
      store.importGuest();
      showNotice("Локальные записи добавлены в аккаунт");
    } catch (error) {
      showNotice(error.message);
    }
  }
});

document.addEventListener("input", event => {
  const field = event.target;
  if (field.id === "catalog-search") {
    query = field.value;
    renderCatalog();
  }
  if (field.id === "draft-search") {
    draft.query = field.value;
    renderDraftCatalog();
  }
  if (field.form?.dataset.form === "draft" && field.name === "amount") {
    draft.items.get(field.closest(".draft-item").dataset.id).amount = field.value;
    renderDraftTotal();
  }
  if (field.id === "entry-search") {
    const value = field.value.trim().toLowerCase();
    for (const choice of field.form.elements.product.options) {
      choice.hidden = Boolean(choice.value) && !choice.selected && !choice.textContent.toLowerCase().includes(value);
    }
  }
  if (field.form?.dataset.form === "entry" && field.name === "amount") previewPortion(field.form);
});

document.addEventListener("change", event => {
  const field = event.target;
  if (field.id === "selected-date" && /^\d{4}-\d{2}-\d{2}$/.test(field.value)) selectDay(field.value);
  if (field.form?.dataset.form === "product" && field.name === "basis") updateBasis(field.form);
  if (field.form?.dataset.form === "draft" && field.name === "meal") draft.meal = field.value;
  if (field.form?.dataset.form === "draft" && field.name === "unit") {
    draft.items.get(field.closest(".draft-item").dataset.id).unit = field.value;
    renderDraftTotal();
  }
  if (field.form?.dataset.form === "entry" && field.name === "product") {
    entryProduct = editingEntry?.product.id === field.value ? editingEntry.product : catalog()[field.value];
    updateUnits(field.form);
  }
  if (field.form?.dataset.form === "entry" && field.name === "unit") previewPortion(field.form);
});

document.addEventListener("keydown", event => {
  if (event.key === "Enter" && event.target.id === "draft-search") event.preventDefault();
});

document.addEventListener("submit", event => {
  const form = event.target;
  if (!form.dataset.form) return;
  event.preventDefault();
  const errorOutput = form.querySelector(".form-error");
  errorOutput.textContent = "";
  try {
    const data = new FormData(form);
    const type = form.dataset.form;
    if (type === "auth") void submitAuth(form, data);
    if (type === "product") saveProduct(form, data);
    if (type === "entry") saveEntry(data);
    if (type === "draft") saveDraft();
    if (type === "plan") savePlan(data);
    if (type === "goals") {
      store.put([{ id: localKey, payload: valuesFrom(data, true) }]);
      modal.close();
      showNotice("Ориентиры сохранены");
    }
  } catch (error) {
    errorOutput.textContent = error.message;
  }
});

window.addEventListener("hashchange", () => {
  if (modal.open) modal.close();
  render();
  window.scrollTo(0, 0);
});
refresh();
store.init();
