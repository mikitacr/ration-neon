"use strict";

globalThis.nutritionModel = (() => {
  const nutrients = [
    { key: "kcal", label: "Калории", unit: "ккал" },
    { key: "protein", label: "Белки", unit: "г" },
    { key: "fat", label: "Жиры", unit: "г" },
    { key: "carbs", label: "Углеводы", unit: "г" }
  ];
  const meals = [
    { key: "breakfast", label: "Завтрак", time: "09:00", icon: "sunrise" },
    { key: "lunch", label: "Обед", time: "13:00", icon: "sun" },
    { key: "snack", label: "Перекус", time: "16:00", icon: "coffee" },
    { key: "dinner", label: "Ужин", time: "19:00", icon: "moon" },
    { key: "lateSnack", label: "Вечерний перекус", time: "21:30", icon: "coffee" }
  ];
  const bases = { "100g": "На 100 г", kg: "На 1 кг", custom: "На свой вес", unit: "На штуку / единицу", volume: "На объём в мл" };
  const toGrams = { g: 1, kg: 1000 };
  const numberFormat = new Intl.NumberFormat("ru", { maximumFractionDigits: 2 });
  const format = number => number == null ? "—" : numberFormat.format(number);

  function number(value, { positive = false } = {}) {
    if (value == null || String(value).trim() === "") return null;
    const result = Number(String(value).trim().replace(",", "."));
    if (!Number.isFinite(result) || result < 0 || (positive && result === 0)) {
      throw new Error(positive ? "Укажите число больше нуля." : "Укажите неотрицательное число.");
    }
    return result;
  }

  function referenceGrams(product) {
    if (product.basis === "100g") return 100;
    if (product.basis === "kg") return 1000;
    if (product.basis === "unit") return product.unitGrams;
    return product.basisGrams;
  }

  function basisLabel(product) {
    if (product.basis === "unit") {
      return `на 1 ${product.unitLabel || "шт."}${product.unitGrams ? ` · ${format(product.unitGrams)} г` : ""}`;
    }
    if (product.basis === "volume") return `на ${format(product.basisMl)} мл`;
    return `на ${product.basis === "kg" ? "1 кг" : `${format(referenceGrams(product))} г`}`;
  }

  function portion(product, amount, unit) {
    let grams = null;
    if (unit === "unit" && product.unitGrams) grams = amount * product.unitGrams;
    if (unit === "ml" && product.basisMl && product.basisGrams) grams = amount * product.basisGrams / product.basisMl;
    if (unit in toGrams) grams = amount * toGrams[unit];
    const basisWeight = referenceGrams(product);
    let ratio = grams / basisWeight;
    if (unit === "unit" && product.basis === "unit") ratio = amount;
    if (unit === "ml" && product.basis === "volume") ratio = amount / product.basisMl;
    if (!Number.isFinite(ratio) || ratio <= 0 || (grams !== null && !Number.isFinite(grams))) {
      throw new Error("Для пересчёта укажите вес единицы или объёма в карточке продукта.");
    }
    const totals = {};
    for (const { key } of nutrients) {
      const value = product.values[key];
      totals[key] = value == null ? null : value * ratio;
      if (totals[key] !== null && !Number.isFinite(totals[key])) throw new Error("Укажите меньший размер порции.");
    }
    return { grams, totals };
  }

  function summarize(entries) {
    const result = {};
    for (const { key } of nutrients) {
      const known = entries.filter(entry => entry.totals[key] != null);
      result[key] = {
        value: known.length ? known.reduce((sum, entry) => sum + entry.totals[key], 0) : (entries.length ? null : 0),
        partial: known.length < entries.length
      };
    }
    return result;
  }

  function dateKey(date = new Date()) {
    return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
      .map(value => String(value).padStart(2, "0")).join("-");
  }

  const dateFrom = key => new Date(`${key}T12:00:00`);

  function shiftDay(key, days) {
    const date = dateFrom(key);
    date.setDate(date.getDate() + days);
    return dateKey(date);
  }

  function weekOf(key) {
    const monday = shiftDay(key, -((dateFrom(key).getDay() + 6) % 7));
    return Array.from({ length: 7 }, (_, index) => shiftDay(monday, index));
  }

  return { nutrients, meals, bases, format, number, referenceGrams, basisLabel, portion, summarize, dateKey, dateFrom, shiftDay, weekOf };
})();
