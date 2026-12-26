const assert = require("node:assert/strict");

module.exports = async function keepDraft(page, field) {
  const value = await field.inputValue();
  await field.press("Escape");
  await page.getByRole("button", { name: "继续编辑" }).click();
  assert.equal(await field.inputValue(), value);
  console.log("PASS keep draft", await field.getAttribute("type"));
};
