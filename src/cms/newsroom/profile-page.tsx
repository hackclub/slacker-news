/** @jsxRuntime automatic */
/** @jsxImportSource react */
/**
 * The Profile page of the admin: display name, bio and picture. It is a
 * React page, not blocks, because blocks cannot take a file.
 *
 * A picture is uploaded to EmDash's media API like an article's image, and
 * the profile route (plugin.ts, `profile`) then makes it the person's own if
 * they uploaded it. src/cms/newsroom/submitters.ts limits what a submitter may
 * upload; the same limit is shown here so they are told before they try.
 */
import { useEffect, useRef, useState } from "react";

const ROUTE = "/_emdash/api/plugins/newsroom/profile";
const MEDIA = "/_emdash/api/media";
const HEADERS = {
  "Content-Type": "application/json",
  "X-EmDash-Request": "1",
};
const NAME_MAX = 60;
const BIO_MAX = 600;
const ACCEPT = "image/png,image/jpeg,image/gif,image/webp,image/avif";
const MAX_MB = 5;

type Profile = {
  name: string;
  bio: string;
  picture: string | null;
  slackPicture: string | null;
};
type Answer = { ok: boolean; error?: string; profile?: Profile };

async function call(body: Record<string, unknown>): Promise<Answer> {
  try {
    const response = await fetch(ROUTE, {
      method: "POST",
      credentials: "same-origin",
      headers: HEADERS,
      body: JSON.stringify(body),
    });
    const json = await response.json();
    return (json?.data ?? json) as Answer;
  } catch {
    return { ok: false, error: "Could not reach the server." };
  }
}

/** Uploads to the media API and returns the new media's id. */
async function upload(file: File): Promise<string> {
  const form = new FormData();
  form.append("file", file);
  const response = await fetch(MEDIA, {
    method: "POST",
    credentials: "same-origin",
    headers: { "X-EmDash-Request": "1" },
    body: form,
  });
  const json = await response.json().catch(() => null);
  if (!response.ok)
    throw new Error(
      json?.error?.message ?? `The upload failed (${response.status}).`,
    );
  const item = json?.data?.item ?? json?.data ?? json?.item;
  if (!item?.id) throw new Error("The server did not say where it put it.");
  return String(item.id);
}

const field =
  "block w-full rounded-md border border-kumo-line bg-kumo-base p-2";
const button =
  "rounded-md border border-kumo-line px-3 py-1.5 text-sm hover:bg-kumo-tint disabled:opacity-50";

function ProfilePage() {
  const [profile, setProfile] = useState<Profile>();
  const [name, setName] = useState("");
  const [bio, setBio] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error: boolean }>();
  const file = useRef<HTMLInputElement>(null);

  const show = (answer: Answer, done: string) => {
    if (answer.ok && answer.profile) {
      setProfile(answer.profile);
      setName(answer.profile.name);
      setBio(answer.profile.bio);
      if (done) setNotice({ text: done, error: false });
    } else {
      setNotice({ text: answer.error ?? "That did not work.", error: true });
    }
  };

  useEffect(() => {
    void call({ op: "get" }).then((answer) => show(answer, ""));
  }, []);

  const run = async (work: () => Promise<Answer>, done: string) => {
    setBusy(true);
    setNotice(undefined);
    try {
      show(await work(), done);
    } catch (error) {
      setNotice({
        text: error instanceof Error ? error.message : String(error),
        error: true,
      });
    } finally {
      setBusy(false);
    }
  };

  const pick = (chosen: File | undefined) => {
    if (file.current) file.current.value = "";
    if (!chosen) return;
    if (chosen.size > MAX_MB * 1024 * 1024)
      return setNotice({
        text: `Pictures can be up to ${MAX_MB} MB.`,
        error: true,
      });
    void run(
      async () => call({ op: "upload", mediaId: await upload(chosen) }),
      "Picture saved.",
    );
  };

  if (!profile)
    return (
      <div className="p-6">
        {notice ? notice.text : "Loading your profile…"}
      </div>
    );

  return (
    <div className="mx-auto max-w-xl space-y-6 p-6">
      <h1 className="text-2xl font-semibold">Profile</h1>

      <section className="flex items-center gap-4">
        {profile.picture ? (
          <img
            src={profile.picture}
            alt=""
            className="h-24 w-24 rounded-full border border-kumo-line object-cover"
            referrerPolicy="no-referrer"
          />
        ) : (
          <div className="flex h-24 w-24 items-center justify-center rounded-full border border-kumo-line text-sm">
            No picture
          </div>
        )}
        <div className="space-y-2">
          <input
            ref={file}
            type="file"
            accept={ACCEPT}
            hidden
            onChange={(event) => pick(event.target.files?.[0])}
          />
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className={button}
              disabled={busy}
              onClick={() => file.current?.click()}
            >
              Upload a picture
            </button>
            {profile.slackPicture && (
              <button
                type="button"
                className={button}
                disabled={busy}
                onClick={() =>
                  run(() => call({ op: "slack" }), "Picture saved.")
                }
              >
                Use my Slack picture
              </button>
            )}
            {profile.picture && (
              <button
                type="button"
                className={button}
                disabled={busy}
                onClick={() =>
                  run(() => call({ op: "clear" }), "Picture removed.")
                }
              >
                Remove
              </button>
            )}
          </div>
          <p className="text-xs">
            PNG, JPEG, GIF, WebP or AVIF, up to {MAX_MB} MB. An uploaded picture
            replaces the Slack one.
          </p>
        </div>
      </section>

      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          void run(() => call({ op: "save", name, bio }), "Profile saved.");
        }}
      >
        <label className="block">
          <span className="mb-1 block text-sm font-medium">Display name</span>
          <input
            className={field}
            value={name}
            maxLength={NAME_MAX}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        <label className="block">
          <span className="mb-1 block text-sm font-medium">Bio</span>
          <textarea
            className={field}
            rows={5}
            value={bio}
            maxLength={BIO_MAX}
            placeholder="A few lines about you, shown on your author page."
            onChange={(event) => setBio(event.target.value)}
          />
          <span className="text-xs">
            {bio.length} of {BIO_MAX}
          </span>
        </label>
        <button
          type="submit"
          className={button}
          disabled={busy || !name.trim()}
        >
          Save
        </button>
      </form>

      {notice && (
        <p role="status" className={notice.error ? "text-kumo-danger" : ""}>
          {notice.text}
        </p>
      )}
      <p className="text-xs">
        Your bio and picture appear on your author page, with the articles you
        wrote. Editors credit you on an article; your name there is the one you
        had when your bio was first saved.
      </p>
    </div>
  );
}

// EmDash renders a page as `<Page />`, so it wants the component, not an element.
export const profilePages = { "/profile": ProfilePage };
