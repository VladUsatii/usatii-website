import ffmpeg from "@ffmpeg-installer/ffmpeg";
import sharp from "sharp";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

const exec = promisify(execFile);
const outro = path.join(process.cwd(), "public/images/brand/social-outro.jpg");
const imageFile = (id) => /\.(jpe?g|webp|png)$/.test(id);

async function run(args, cwd) {
  return exec(
    ffmpeg.path,
    ["-nostdin", "-hide_banner", "-loglevel", "error", "-y", ...args],
    { cwd, timeout: 60000, encoding: "buffer", maxBuffer: 1024 * 1024 },
  );
}
export async function withTemp(fn) {
  const dir = await mkdtemp(path.join(tmpdir(), "usatii-social-"));
  try {
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
const movieInput = (id, start = 0) => [
  "-protocol_whitelist",
  "file",
  "-f",
  "mov",
  "-ss",
  String(start),
  "-i",
  id,
];
export async function sample(dir, id, bytes) {
  if (imageFile(id))
    return {
      image: await sharp(bytes)
        .rotate()
        .resize(384, 384, { fit: "inside" })
        .jpeg()
        .toBuffer(),
      times: [0],
    };
  await writeFile(path.join(dir, id), bytes);
  const probe = await exec(
    ffmpeg.path,
    ["-hide_banner", ...movieInput(id), "-t", "0", "-f", "null", "-"],
    { cwd: dir, timeout: 10000 },
  );
  const match = probe.stderr.match(/Duration: (\d+):(\d+):([\d.]+)/);
  const duration = match
    ? Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3])
    : 0;
  const times = [
    0,
    ...(duration > 3
      ? [Math.floor(duration * 0.4), Math.floor(duration * 0.75)]
      : []),
  ];
  const tiles = [];
  for (const start of times) {
    const { stdout } = await run(
      [
        ...movieInput(id, start),
        "-an",
        "-vf",
        "scale=256:256:force_original_aspect_ratio=decrease,pad=256:256:(ow-iw)/2:(oh-ih)/2",
        "-frames:v",
        "1",
        "-f",
        "image2pipe",
        "-vcodec",
        "mjpeg",
        "pipe:1",
      ],
      dir,
    );
    if (!stdout.length) break;
    tiles.push({ input: stdout, left: 256 * tiles.length, top: 0 });
  }
  if (!tiles.length) throw Error("The video has no readable frames.");
  await rm(path.join(dir, id));
  const image = await sharp({
    create: {
      width: 256 * tiles.length,
      height: 256,
      channels: 3,
      background: "black",
    },
  })
    .composite(tiles)
    .jpeg()
    .toBuffer();
  return { image, times: times.slice(0, tiles.length) };
}

function overlay(text, width, height, title = false) {
  const escape = (str) =>
    str
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;");
  const lines = [];
  for (const word of text.toUpperCase().split(/\s+/)) {
    if (!lines.length || (lines.at(-1) + " " + word).length > 24)
      lines.push(word);
    else lines[lines.length - 1] += " " + word;
  }
  const size = Math.round(width * 0.052);
  return Buffer.from(
    '<svg width="' +
      width +
      '" height="' +
      height +
      '">' +
      (title
        ? '<rect width="100%" height="100%" fill="#cfb168"/>'
        : '<rect width="100%" height="100%" fill="#000" opacity=".26"/>') +
      '<g text-anchor="middle" font-family="sans-serif" font-size="' +
      size +
      '" fill="' +
      (title ? "#151411" : "#f2d071") +
      '">' +
      lines
        .map(
          (line, i) =>
            '<text x="50%" y="' +
            (height * 0.5 + (i - (lines.length - 1) / 2) * size * 1.15) +
            '">' +
            escape(line) +
            "</text>",
        )
        .join("") +
      "</g></svg>",
  );
}
export async function renderMedia({ dir, style, shots, title, music, load }) {
  const photos = style === "photos",
    wide = style === "detail";
  const [w, h] = photos ? [1080, 1440] : wide ? [1280, 720] : [720, 1280];
  const exports = [],
    parts = [];
  const scale =
    "scale=" +
    w +
    ":" +
    h +
    ":force_original_aspect_ratio=increase,crop=" +
    w +
    ":" +
    h +
    ",setsar=1";
  async function segment(input, duration, label, still = false, start = 0) {
    const name = "clip-" + parts.length + ".mp4";
    const args = still ? ["-loop", "1", "-i", input] : movieInput(input, start);
    if (label) {
      await sharp(overlay(label, w, h))
        .png()
        .toFile(path.join(dir, "overlay.png"));
      args.push(
        "-i",
        "overlay.png",
        "-filter_complex",
        "[0:v]" + scale + "[base];[base][1:v]overlay[v]",
      );
    } else args.push("-vf", scale);
    // Normalize every segment to stereo AAC so cuts concatenate with or without source sound.
    let audio = "anullsrc=r=48000:cl=stereo";
    if (!still && !music) {
      const probe = await exec(
        ffmpeg.path,
        [
          "-hide_banner",
          ...movieInput(input, start),
          "-t",
          "0",
          "-f",
          "null",
          "-",
        ],
        { cwd: dir, timeout: 10000 },
      );
      if (/Stream #0:\d+.*Audio:/.test(probe.stderr)) audio = null;
    }
    const audioIndex = label ? 2 : 1;
    // Input arguments must precede output filters and stream mapping.
    if (audio)
      args.splice(
        label ? args.indexOf("-filter_complex") : args.indexOf("-vf"),
        0,
        "-f",
        "lavfi",
        "-i",
        audio,
      );
    args.push(
      "-map",
      label ? "[v]" : "0:v:0",
      "-map",
      audio ? audioIndex + ":a:0" : "0:a:0",
    );
    await run(
      [
        ...args,
        "-t",
        String(duration),
        "-c:a",
        "aac",
        "-ar",
        "48000",
        "-ac",
        "2",
        "-r",
        "30",
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-threads",
        "2",
        "-pix_fmt",
        "yuv420p",
        name,
      ],
      dir,
    );
    const data = await readFile(path.join(dir, name));
    if (data.length < 1500)
      throw Error("A selected shot has no frames. Choose an earlier moment.");
    parts.push(name);
  }
  if (style === "comparison") {
    await sharp(overlay("This vs. that · " + title, w, h, true))
      .composite([
        {
          input: path.join(process.cwd(), "data/social/comparison-header.png"),
          left: 0,
          top: 0,
        },
      ])
      .png()
      .toFile(path.join(dir, "title.png"));
    await segment("title.png", 2.5, "", true);
  }
  for (const shot of shots) {
    const bytes = await load(shot.id),
      still = imageFile(shot.id);
    const file = path.join(dir, shot.id);
    await writeFile(file, bytes);
    if (photos) {
      if (!still)
        await run(
          [...movieInput(shot.id, shot.start), "-frames:v", "1", "frame.jpg"],
          dir,
        );
      exports.push(
        await sharp(still ? bytes : path.join(dir, "frame.jpg"))
          .rotate()
          .resize(w, h, { fit: "cover", position: "attention" })
          .jpeg({ quality: 91 })
          .toBuffer(),
      );
      if (!still) await rm(path.join(dir, "frame.jpg"));
    } else {
      if (still)
        await sharp(bytes).rotate().png().toFile(path.join(dir, "still.png"));
      await segment(
        still ? "still.png" : shot.id,
        shot.seconds,
        style === "comparison" ? shot.label : "",
        still,
        shot.start,
      );
    }
    await rm(file);
  }
  if (photos) return exports;
  // Fit the complete reference end slate inside either canvas.
  await sharp(outro)
    .resize(w, h, { fit: "contain", background: "#040509" })
    .png()
    .toFile(path.join(dir, "end.png"));
  await segment("end.png", 2.5, "", true);
  await writeFile(
    path.join(dir, "clips.txt"),
    parts.map((name) => "file '" + name + "'").join("\n"),
  );
  const args = ["-f", "concat", "-safe", "1", "-i", "clips.txt"];
  if (music) {
    await writeFile(path.join(dir, music), await load(music));
    args.push(
      "-stream_loop",
      "-1",
      "-protocol_whitelist",
      "file",
      "-f",
      music.endsWith(".mp3") ? "mp3" : "mov",
      "-i",
      music,
      "-map",
      "0:v",
      "-map",
      "1:a:0",
      "-c:a",
      "aac",
      "-b:a",
      "160k",
      "-shortest",
    );
  }
  await run(
    [...args, "-c:v", "copy", "-movflags", "+faststart", "post.mp4"],
    dir,
  );
  return [await readFile(path.join(dir, "post.mp4"))];
}
