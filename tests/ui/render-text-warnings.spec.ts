import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { draft, scene } from "../support/http";

test("Video studio identifies the affected field and leaves supported SRT-only exports available", async ({
  page,
}) => {
  const headers = { "X-Requested-With": "MarketingOS" };
  const register = await page.request.post("/api/auth/register", {
    headers,
    data: {
      name: "Render text QA",
      email: `render-text-${randomUUID()}@example.test`,
      password: "Isolated browser password 123",
    },
  });
  expect(register.status()).toBe(201);
  const org = await page.request.post("/api/organizations", {
    headers,
    data: { name: "Render text QA", timezone: "Asia/Kolkata" },
  });
  expect(org.status()).toBe(201);
  const root = "/api/workspaces/" + (await org.json()).id;
  async function save(title: string, onScreenText: string) {
    const res = await page.request.post(root + "/content", {
      headers,
      data: {
        ...draft,
        title,
        format: "Video",
        scenes: [
          {
            ...scene,
            onScreenText,
            caption: "\u4fae\ufe00",
            captionCues: [{ start: 0, end: 1, text: "Override" }],
          },
          {
            ...scene,
            id: "closing",
            captionCues: [
              { start: 0, end: 1, text: "Closing" },
              { start: 1, end: 2, text: "\u5026\u{e0100}" },
            ],
          },
        ],
      },
    });
    expect(res.status()).toBe(201);
    return (await res.json()).id;
  }
  const captionOnly = await save("Caption only", "Opening");
  const withTitle = await save("Title and caption", "\u4fae\ufe00");
  const submissions: string[] = [];
  page.on("request", (req) => {
    if (req.method() === "POST" && req.url().endsWith(root + "/renders"))
      submissions.push(req.url());
  });
  await page.goto("/");
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Video studio", exact: true })
    .click();
  const studio = page.getByRole("region", { name: "Video rendering" });
  const select = studio.getByLabel("Video draft");
  const burn = studio.getByLabel("Burn scene captions into video");
  const render = studio.getByRole("button", {
    name: "Render video",
    exact: true,
  });
  const alert = studio
    .getByRole("alert")
    .filter({ hasText: "character variants" });
  await select.selectOption(captionOnly);
  await expect(alert).toContainText("Scene 2 · Caption cue 2");
  await expect(alert).toContainText("SRT file only");
  await expect(alert).not.toContainText("Scene 1");
  await expect(render).toBeDisabled();
  await expect(render).toHaveAccessibleDescription(/Scene 2 · Caption cue 2/);
  await burn.uncheck();
  await expect(alert).toHaveCount(0);
  await expect(render).toBeEnabled();
  await select.selectOption(withTitle);
  await expect(alert).toContainText("Scene 1 · On-screen text");
  await expect(alert).not.toContainText("SRT file only");
  await expect(render).toBeDisabled();
  await burn.check();
  await expect(alert.getByRole("listitem")).toHaveCount(2);
  expect(submissions).toEqual([]);
  const saved = await page.request.get(root + "/content/" + withTitle);
  const { item } = await saved.json();
  expect(item.revision).toBe(1);
  expect(item.scenes[0].onScreenText).toBe("\u4fae\ufe00");
  expect(item.scenes[1].captionCues[1].text).toBe("\u5026\u{e0100}");
});
