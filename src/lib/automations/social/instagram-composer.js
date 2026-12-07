import "server-only";
const instagram = "https://www.instagram.com";

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const normalize = (text) => String(text).replace(/\r\n/g, "\n").trim();
const postLink = /^https:\/\/www\.instagram\.com\/(?:p|reel)\/[\w-]+\/$/;

export async function signInToInstagram(page, handle) {
  const loginUrl = new URL(page.url());
  if (
    loginUrl.origin !== instagram ||
    !/^\/accounts\/login\/?$/.test(loginUrl.pathname)
  )
    return false;
  const note = process.env.INSTAGRAM_LOGIN_NOTE || "";
  const username = note.match(/^Username:[ \t]*(.+)$/im)?.[1].trim();
  const password = note.match(/^Password:[ \t]*(.+)$/im)?.[1].trim();
  if (!username || username.toLowerCase() !== handle || !password) return false;
  const userInput = page
    .locator('input[name="username"],input[autocomplete="username"]')
    .first();
  const passwordInput = page.locator('input[type="password"]').first();
  await userInput.waitFor({ state: "visible", timeout: 10000 }).catch(() => {});
  if (!(await userInput.isVisible()) || !(await passwordInput.isVisible()))
    return false;
  // Pin both input handles to this document. Navigation detaches them.
  const userField = await userInput.elementHandle(),
    passField = await passwordInput.elementHandle();
  if (!userField || !passField || new URL(page.url()).origin !== instagram)
    return false;
  await userField.fill(username);
  await passField.fill(password);
  await passField.press("Enter");
  await passwordInput
    .waitFor({ state: "hidden", timeout: 20000 })
    .catch(() => {});
  return true;
}

async function verifyAccount(page, handle) {
  if (new URL(page.url()).origin !== instagram)
    throw Error("Open Instagram in the publisher Chrome window.");
  // The navigation Profile control identifies the viewer. Feed avatars can link to any account.
  const profile = page
    .getByRole("link", { name: "Profile", exact: true })
    .or(
      page
        .locator("a")
        .filter({ has: page.locator('svg[aria-label="Profile"]') }),
    );
  await profile
    .first()
    .waitFor({ state: "visible", timeout: 10000 })
    .catch(() => {});
  const links = await profile.evaluateAll((nodes) =>
    nodes
      .filter((n) => n.getBoundingClientRect().width > 0)
      .map((n) => n.pathname),
  );
  if (!links.length || links.some((link) => link !== "/" + handle + "/"))
    throw Object.assign(
      Error("Sign into @" + handle + " in the publisher Chrome window."),
      { login: true },
    );
}
async function recentPosts(page, handle) {
  await page.goto(instagram + "/" + handle + "/", {
    waitUntil: "domcontentloaded",
  });
  await page.locator("main").waitFor();
  await page
    .locator('main a[href*="/p/"],main a[href*="/reel/"]')
    .first()
    .waitFor({ timeout: 12000 });
  return page
    .locator("main a")
    .evaluateAll((nodes) =>
      nodes.map((n) => n.href).filter((h) => /\/(p|reel)\/[\w-]+\/$/.test(h)),
    );
}
function canonical(href) {
  const url = new URL(href);
  const m = url.pathname.match(/\/(p|reel)\/([\w-]+)\/$/);
  return url.origin === instagram && m
    ? instagram + "/" + m[1] + "/" + m[2] + "/"
    : null;
}
async function findPublished(page, handle, before, caption) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const links = await recentPosts(page, handle);
    for (const href of links
      .filter((h) => !before.has(canonical(h)))
      .slice(0, 4)) {
      const link = canonical(href);
      if (!link || !postLink.test(link)) continue;
      await page.goto(link, { waitUntil: "domcontentloaded" });
      const text = page.getByText(caption, { exact: true }).first();
      if (
        await text.waitFor({ timeout: 5000 }).then(
          () => true,
          () => false,
        )
      )
        return link;
    }
    await delay(3000);
  }
  throw Error(
    "Share was clicked. Check the Instagram profile to confirm the result.",
  );
}
async function prepare(page, context, job, command) {
  let uploaded = false;
  for (let i = 0; i < 16; i++) {
    if (new URL(page.url()).origin !== instagram)
      throw Error("Instagram composer left its origin.");
    const dialog = page.getByRole("dialog").last();
    const root = (await dialog.isVisible()) ? dialog : page;
    const caption = root
      .locator(
        'textarea[aria-label*="caption" i],textarea[placeholder*="caption" i],[contenteditable="true"][aria-label*="caption" i], [contenteditable="true"][role="textbox"][data-lexical-editor]',
      )
      .first();
    if (uploaded && (await caption.isVisible())) {
      await caption.fill(job.caption);
      const value = await caption.evaluate((el) => el.value ?? el.innerText);
      if (normalize(value) !== normalize(job.caption))
        throw Error("The caption differs from the approved copy.");
      const share = root.getByRole("button", { name: "Share", exact: true });
      await share.waitFor({ timeout: 10000 });
      return share;
    }
    const input = root
      .locator(
        'input[type=file][accept*="image"],input[type=file][accept*="video"]',
      )
      .first();
    const selectFile = root
      .getByRole("button", { name: /select from computer/i })
      .first();
    if (
      !uploaded &&
      (await dialog.isVisible()) &&
      ((await input.count()) || (await selectFile.isVisible()))
    ) {
      const media = [];
      for (const file of job.files) {
        const res = await context.request.get(file.url, { timeout: 90000 });
        if (!res.ok()) throw Error("Unable to download the approved media.");
        media.push({
          name: file.id,
          mimeType: file.id.endsWith(".mp4") ? "video/mp4" : "image/jpeg",
          buffer: await res.body(),
        });
        await res.dispose();
      }
      if (await input.count()) await input.setInputFiles(media);
      else {
        const [chooser] = await Promise.all([
          page.waitForEvent("filechooser"),
          selectFile.click(),
        ]);
        await chooser.setFiles(media);
      }
      uploaded = true;
      await delay(1800);
      continue;
    }
    const controls = [];
    const choices = uploaded
      ? ["Next", "Continue", "OK"]
      : ["Post", "Create", "New post"];
    for (const label of choices) {
      const match = root
        .getByRole("button", { name: label, exact: true })
        .or(root.getByRole("link", { name: label, exact: true }))
        .or(root.getByText(label, { exact: true }))
        .filter({ visible: true })
        .first();
      if (await match.isVisible()) controls.push({ label, match });
    }
    if (!controls.length) {
      await delay(1000);
      continue;
    }
    const { index } = await command("choose", {
      controls: controls.map((c) => c.label),
    });
    await controls[index].match.click();
    await delay(1000);
  }
  throw Error("The Instagram composer needs attention before sharing.");
}

export async function deliver(context, page, job, command) {
  let sharing = false;
  const profile = await context.newPage();
  try {
    if (/challenge|two_factor|checkpoint/.test(new URL(page.url()).pathname))
      throw Object.assign(Error("Complete Instagram verification in Chrome."), {
        login: true,
      });
    if (!job.resumingLogin) {
      await page.goto(instagram + "/", { waitUntil: "domcontentloaded" });
      try {
        await verifyAccount(page, job.handle);
      } catch {
        if (
          !/challenge|two_factor|checkpoint/.test(new URL(page.url()).pathname)
        ) {
          await page.goto(instagram + "/accounts/login/", {
            waitUntil: "domcontentloaded",
          });
          if (!(await signInToInstagram(page, job.handle)))
            throw Object.assign(
              Error("Complete sign-in in the hosted Chrome window."),
              { login: true },
            );
        }
      }
    }
    await page.locator("a[href]").first().waitFor({ timeout: 15000 });
    await verifyAccount(page, job.handle);
    const before = new Set(
      (await recentPosts(profile, job.handle)).map(canonical),
    );
    const share = await prepare(page, context, job, command);
    // Check the signed-in identity again in the same profile before the final click.
    await profile.goto(instagram + "/", { waitUntil: "domcontentloaded" });
    await verifyAccount(profile, job.handle);
    await command("share");
    sharing = true;
    await share.click({ timeout: 10000 });
    const permalink = await findPublished(
      profile,
      job.handle,
      before,
      job.caption,
    );
    await command("done", { permalink });
  } catch (error) {
    await command(
      sharing ? "uncertain" : error.login ? "login" : "retry",
    ).catch(() => {});
    throw error;
  } finally {
    await profile.close();
  }
}
