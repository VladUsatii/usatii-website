import { useState } from "react";
import { styles as profiles } from "@/lib/automations/social/config";
import styles from "./AutomationsTab.module.css";

const path = "/api/dashboard/automations/social/";
const visuals = ".jpg,.jpeg,.png,.webp,.mp4,.mov";
async function upload(file) {
  const options = {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: file.name, size: file.size }),
  };
  async function call(url, init) {
    const response = await fetch(url, init);
    const result = await response.json();
    if (!response.ok) throw Error(result.error || "Upload unavailable.");
    return result;
  }
  const direct = await call(path, options);
  const put = await fetch(direct.url, {
    method: "PUT",
    headers: direct.headers,
    body: file,
  }).catch(() => null);
  if (put?.ok) return direct.id;
  const { id, chunkSize } = await call(path + "?chunks=1", options);
  for (let offset = 0; offset < file.size; offset += chunkSize) {
    await call(path + "?id=" + id + "&part=" + offset / chunkSize, {
      method: "PUT",
      body: file.slice(offset, offset + chunkSize),
    });
  }
  await call(path + "?finish=" + id, { method: "POST" });
  return "part-" + id + "." + file.name.split(".").pop().toLowerCase();
}
export function SocialIntake({ disabled, start }) {
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState(""),
    [style, setStyle] = useState("exterior");
  async function submit(e) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const chosen = (key) => data.getAll(key).filter((file) => file?.size);
    const files = chosen("files"),
      refs = chosen("references"),
      music = chosen("music");
    if (files.length < 1 || files.length > 12 || refs.length > 3) {
      setMessage("Choose 1–12 project files and up to 3 style references.");
      return;
    }
    if ([...files, ...refs, ...music].some((f) => f.size > 64 * 1024 * 1024)) {
      setMessage("Each file must be 64 MB or smaller.");
      return;
    }
    setBusy(true);
    try {
      const add = async (list) => {
        const ids = [];
        for (const file of list) {
          setMessage("Uploading " + file.name);
          ids.push(await upload(file));
        }
        return ids;
      };
      const input = {
        style,
        facts: data.get("facts"),
        destination: data.get("destination"),
        files: await add(files),
        references: await add(refs),
        music: (await add(music))[0] || null,
      };
      setMessage("Starting the edit…");
      await start(input);
    } catch (error) {
      setMessage(error.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className={styles.takeoffStart} onSubmit={submit}>
      <h2>Create social post</h2>
      <fieldset disabled={busy || disabled}>
        <label>
          Post style
          <select value={style} onChange={(e) => setStyle(e.target.value)}>
            {Object.entries(profiles).map(([key, name]) => (
              <option key={key} value={key}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Project photos and videos
          <input name="files" type="file" accept={visuals} multiple required />
        </label>
        <label>
          Project facts and editing direction
          <textarea name="facts" rows={2} maxLength={3000} />
        </label>
        <label>
          Additional style examples (optional)
          <input name="references" type="file" accept={visuals} multiple />
        </label>
        {style !== "photos" && (
          <label>
            Soundtrack (optional MP3 or M4A)
            <input type="file" name="music" accept=".mp3,.m4a" />
          </label>
        )}
        <label>
          Delivery
          <select name="destination">
            <option value="export">Download finished media</option>
            <option value="instagram">Publish to Instagram after review</option>
          </select>
        </label>
        <button type="submit">Generate draft</button>
      </fieldset>
      <p role="status">
        {message ||
          (disabled
            ? "Publish the workflow to start an edit."
            : "Choose up to 12 project files, 64 MB each.")}
      </p>
    </form>
  );
}
export function SocialPackage({ files, runId }) {
  return (
    <ol>
      {files.map((id, i) => {
        const url =
          path +
          "?file=" +
          encodeURIComponent(id) +
          (runId ? "&run=" + encodeURIComponent(runId) : "");
        return (
          <li key={id + "-" + i}>
            {id.endsWith(".mp4") ? (
              <video
                controls
                preload="metadata"
                src={url}
                style={{ width: "100%", maxHeight: 420 }}
              />
            ) : (
              <img
                alt={"Post image " + (i + 1)}
                src={url}
                style={{ maxWidth: "100%", maxHeight: 420 }}
              />
            )}
            <a href={url + "&download=1"}>
              Download {id.endsWith(".mp4") ? "video" : "image " + (i + 1)}
            </a>
          </li>
        );
      })}
    </ol>
  );
}
export function SocialReview({ review, busy, submit, revise, runId }) {
  const [caption, setCaption] = useState(review.caption);
  return (
    <>
      <SocialPackage runId={runId} files={review.files} />
      {revise && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            revise(new FormData(e.currentTarget).get("direction"));
          }}
        >
          <label>
            Request a new edit
            <textarea
              name="direction"
              placeholder="Give the finished room more time"
              maxLength={1200}
              required
            />
          </label>
          <button disabled={busy}>Generate revised draft</button>
        </form>
      )}
      <label>
        Instagram caption
        <textarea
          rows={7}
          maxLength={2200}
          value={caption}
          onChange={(e) => setCaption(e.target.value)}
        />
      </label>
      {review.deliveryNotice && <p role="status">{review.deliveryNotice}</p>}
      {review.username && <p>Destination: @{review.username}</p>}
      <button
        disabled={busy || !caption.trim()}
        onClick={() =>
          submit({ operationId: review.operationId, caption, publish: false })
        }
      >
        Approve for download
      </button>
      {review.account && (
        <button
          disabled={busy || !caption.trim()}
          onClick={() =>
            submit({
              operationId: review.operationId,
              account: review.account,
              caption,
              publish: true,
            })
          }
        >
          Approve and publish to @{review.username}
        </button>
      )}
    </>
  );
}

export function SocialStyleExamples({ notes, onChange }) {
  const [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false);
  async function learn(files) {
    if (!files.length) return;
    if (
      files.length > 3 ||
      files.some((file) => file.size > 64 * 1024 * 1024)
    ) {
      setMessage("Add up to three examples per batch, 64 MB each.");
      return;
    }
    setBusy(true);
    setMessage("Reading the style examples…");
    try {
      const references = [];
      for (const file of files) references.push(await upload(file));
      const response = await fetch(path + "?style=1", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ references, notes }),
      });
      const result = await response.json();
      if (!response.ok) throw Error(result.error);
      onChange(result.notes);
      setMessage(
        "Review the updated editing directions, then save the workflow.",
      );
    } catch (error) {
      setMessage(error.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <label>
        Learn editing directions from examples
        <input
          type="file"
          multiple
          accept={visuals}
          disabled={busy}
          onChange={(e) => {
            void learn(Array.from(e.target.files));
            e.target.value = "";
          }}
        />
      </label>
      <p role="status">{message}</p>
    </>
  );
}
