const assert = require("node:assert/strict");

module.exports = async function keepDraft(page, field) {
  const value = await field.inputValue();
  if (!(await page.getByRole("dialog").count()))
    await page.locator("#policy-actions").getByText("有未应用的修改").waitFor();
  await page.mouse.click(3, 3);
  assert.equal(await field.inputValue(), value);
  console.log("PASS keep draft", await field.getAttribute("type"));
};
