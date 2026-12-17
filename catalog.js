"use strict";

// racion_kbju.txt: kcal, protein, fat, and carbs per 100 g or 100 ml.
window.nutritionCatalog = [
  { id: "egg", name: "Варёные яйца", servingGrams: 100, unitGrams: 50, nutrition: [155, 12.6, 10.6, 1.1] },
  { id: "oats", name: "Овсянка", servingGrams: 40, nutrition: [410, 10, 7, 76.8] },
  { id: "milk", name: "Молоко 3,2%", basis: "volume", basisMl: 100, servingMl: 150, nutrition: [60, 3, 3.2, 4.7] },
  { id: "bread", name: "Цельнозерновой хлеб", servingGrams: 40, nutrition: [240, 8, 3, 45.3] },
  { id: "flax", name: "Молотые семена льна", servingGrams: 10, nutrition: [534, 18.3, 42.2, 1.6] },
  { id: "rice", name: "Рис сухой", servingGrams: 100, nutrition: [350, 7, 1, 78.3] },
  { id: "chicken", name: "Куриная грудка сырая", servingGrams: 150, nutrition: [120, 22.5, 2.6, 0] },
  { id: "cabbage", name: "Белокочанная капуста", servingGrams: 100, nutrition: [25, 1.3, 0.1, 3.3] },
  { id: "napa-cabbage", name: "Пекинская капуста", servingGrams: 100, nutrition: [16, 1.2, 0.2, 2] },
  { id: "carrot", name: "Морковь", servingGrams: 100, nutrition: [35, 0.9, 0.2, 7] },
  { id: "oil", name: "Подсолнечное масло", servingGrams: 10, nutrition: [900, 0, 100, 0] },
  { id: "yogurt", name: "Йогурт Epica 4,8%", servingGrams: 130, nutrition: [110, 5, 4.8, 11.7] },
  { id: "apple", name: "Яблоки", servingGrams: 200, nutrition: [52, 0.3, 0.2, 11.4] },
  { id: "cookie", name: "Печенье", servingGrams: 30, nutrition: [450, 6, 16, 70.5] },
  { id: "tea", name: "Чай без сахара", basis: "volume", basisMl: 100, servingMl: 250, nutrition: [0, 0, 0, 0] },
  { id: "peanut", name: "Арахис несолёный", servingGrams: 20, nutrition: [570, 25.8, 49.2, 8] },
  { id: "buckwheat", name: "Гречка сухая", servingGrams: 100, nutrition: [343, 13.3, 3.4, 64] },
  { id: "pasta", name: "Макароны сухие", servingGrams: 100, nutrition: [350, 12, 1.5, 72] },
  { id: "salt", name: "Соль" },
  { id: "spices", name: "Специи" }
].map(({ nutrition: [kcal = null, protein = null, fat = null, carbs = null] = [], ...product }) => ({
  basis: "100g", ...product, catalogVersion: 2, values: { kcal, protein, fat, carbs }
}));

window.nutritionPlan = {
  breakfast: [["egg", 2, "unit"], ["oats", 40], ["milk", 150, "ml"], ["bread", 40], ["flax", 10]],
  lunch: [["rice", 100], ["chicken", 150], ["cabbage", 100], ["carrot", 50], ["oil", 10]],
  snack: [["yogurt", 130], ["apple", 200], ["cookie", 30], ["tea", 250, "ml"]],
  dinner: [["rice", 100], ["chicken", 150], ["cabbage", 100], ["carrot", 100], ["oil", 10]],
  lateSnack: [["milk", 250, "ml"], ["peanut", 20], ["apple", 200], ["cookie", 20], ["tea", 250, "ml"]]
};
