"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { apiFetch, apiResourceUrl } from "@/lib/api-client";

type Hall = { id: string; name: string; slug: string };
type HallImage = {
  id: string;
  url: string | null;
  image_category: "gallery" | "reference";
  alt_text: string;
  display_order: number;
  is_primary: boolean;
};
type ImageDraft = Pick<HallImage, "image_category" | "alt_text" | "display_order" | "is_primary">;

async function responseMessage(response: Response) {
  const body = (await response.json().catch(() => ({}))) as {
    detail?: string;
    error?: { message?: string };
  };
  return body.error?.message ?? body.detail ?? `Request failed (${response.status}).`;
}

export function BanquetImageManagement({ permissions = [] }: { permissions?: string[] }) {
  const canRead = permissions.includes("banquet.read") || permissions.includes("banquet.images.manage");
  const canManage = permissions.includes("banquet.images.manage");
  const [halls, setHalls] = useState<Hall[]>([]);
  const [hallId, setHallId] = useState("");
  const [images, setImages] = useState<HallImage[]>([]);
  const [imageUrl, setImageUrl] = useState("");
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [altText, setAltText] = useState("");
  const [loadingHalls, setLoadingHalls] = useState(true);
  const [loadingImages, setLoadingImages] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState<ImageDraft | null>(null);

  const selectedHall = useMemo(() => halls.find((hall) => hall.id === hallId) ?? null, [hallId, halls]);

  const loadHalls = useCallback(async (signal?: AbortSignal) => {
    setLoadingHalls(true);
    setError(null);
    try {
      const nextHalls: Hall[] = [];
      let offset = 0;
      let total = Number.POSITIVE_INFINITY;
      while (offset < total) {
        const response = await apiFetch(`/hotel/admin/banquet-halls?offset=${offset}&limit=200`, {
          ...(signal ? { signal } : {}),
        });
        if (!response.ok) throw new Error(await responseMessage(response));
        const body = (await response.json()) as { items?: Hall[]; total?: number };
        const page = body.items ?? [];
        nextHalls.push(...page);
        total = body.total ?? offset + page.length;
        if (page.length === 0) break;
        offset += page.length;
      }
      setHalls(nextHalls);
      setHallId((current) =>
        nextHalls.some((hall) => hall.id === current) ? current : (nextHalls[0]?.id ?? ""),
      );
    } catch (reason) {
      if (signal?.aborted) return;
      setError(reason instanceof Error ? reason.message : "Banquet halls could not be loaded.");
    } finally {
      if (!signal?.aborted) setLoadingHalls(false);
    }
  }, []);

  const loadImages = useCallback(async (
    id: string,
    signal?: AbortSignal,
    timeoutMs = 30_000,
    reportError = true,
  ): Promise<HallImage[]> => {
    if (!id) {
      setImages([]);
      return [];
    }
    setLoadingImages(true);
    setError(null);
    try {
      const response = await apiFetch(
        `/hotel/admin/banquet-halls/${encodeURIComponent(id)}/images`,
        { ...(signal ? { signal } : {}), timeoutMs },
      );
      if (!response.ok) throw new Error(await responseMessage(response));
      const body = (await response.json()) as { items?: HallImage[] };
      const nextImages = body.items ?? [];
      setImages(nextImages);
      return nextImages;
    } catch (reason) {
      if (signal?.aborted) return [];
      if (reportError) {
        setError(reason instanceof Error ? reason.message : "Banquet hall images could not be loaded.");
      }
      return [];
    } finally {
      if (!signal?.aborted) setLoadingImages(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void loadHalls(controller.signal);
    return () => controller.abort();
  }, [loadHalls]);

  useEffect(() => {
    const controller = new AbortController();
    void loadImages(hallId, controller.signal);
    setEditingId(null);
    setDraft(null);
    return () => controller.abort();
  }, [hallId, loadImages]);

  const confirmImageSaved = async (id: string, existingIds: Set<string>) => {
    for (let attempt = 0; attempt < 6; attempt += 1) {
      const currentImages = await loadImages(id, undefined, 10_000, false);
      if (currentImages.some((image) => !existingIds.has(image.id))) return true;
      if (attempt < 5) await new Promise((resolve) => window.setTimeout(resolve, 1500));
    }
    return false;
  };

  const addImage = async () => {
    if (!hallId || (!imageFile && !imageUrl.trim())) return;
    setSaving(true);
    setError(null);
    setFeedback(null);
    try {
      const endpoint = `/hotel/admin/banquet-halls/${encodeURIComponent(hallId)}/images`;
      const existingIds = new Set(images.map((image) => image.id));
      let response: Response | null = null;
      let requestError: unknown = null;
      try {
        if (imageFile) {
          const form = new FormData();
          form.set("file", imageFile);
          form.set("image_category", "gallery");
          form.set("alt_text", altText.trim());
          form.set("display_order", String(images.length));
          form.set("is_primary", String(images.length === 0));
          response = await apiFetch(`${endpoint}/upload`, {
            method: "POST",
            body: form,
            timeoutMs: 180_000,
          });
        } else {
          response = await apiFetch(`${endpoint}/url`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              image_url: imageUrl.trim(),
              image_category: "gallery",
              alt_text: altText.trim(),
              display_order: images.length,
              is_primary: images.length === 0,
            }),
          });
        }
      } catch (reason) {
        requestError = reason;
      }
      if (!requestError && response?.ok) {
        setImageUrl("");
        setImageFile(null);
        setAltText("");
        setFeedback("Image added and linked to this banquet hall.");
        await loadImages(hallId, undefined, 30_000, false);
        return;
      }
      const mayHaveSaved = Boolean(requestError) || (response !== null && response.status >= 500);
      if (mayHaveSaved && (await confirmImageSaved(hallId, existingIds))) {
        setImageUrl("");
        setImageFile(null);
        setAltText("");
        setFeedback("Image was saved successfully; the server confirmation arrived late.");
        setError(null);
        return;
      }
      if (response && !response.ok) throw new Error(await responseMessage(response));
      if (requestError) throw requestError;
      throw new Error("Image could not be confirmed after upload.");
    } catch (reason) {
      setError(
        reason instanceof Error && reason.name === "TimeoutError"
          ? "The image upload took longer than 2 minutes. Check the image list before retrying; the server may still finish saving it."
          : reason instanceof Error
            ? reason.message
            : "Image could not be added.",
      );
    } finally {
      setSaving(false);
    }
  };

  const saveEdit = async (imageId: string) => {
    if (!draft) return;
    setSaving(true);
    setError(null);
    setFeedback(null);
    try {
      const response = await apiFetch(`/hotel/admin/banquet-images/${encodeURIComponent(imageId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(draft),
      });
      if (!response.ok) throw new Error(await responseMessage(response));
      setEditingId(null);
      setDraft(null);
      setFeedback("Image details updated.");
      await loadImages(hallId, undefined, 30_000, false);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Image details could not be saved.");
    } finally {
      setSaving(false);
    }
  };

  const deleteImage = async (image: HallImage) => {
    if (!window.confirm("Delete this image from the selected banquet hall?")) return;
    setSaving(true);
    setError(null);
    setFeedback(null);
    try {
      const response = await apiFetch(`/hotel/admin/banquet-images/${encodeURIComponent(image.id)}`, {
        method: "DELETE",
      });
      if (!response.ok) throw new Error(await responseMessage(response));
      setFeedback("Image deleted.");
      await loadImages(hallId, undefined, 30_000, false);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Image could not be deleted.");
    } finally {
      setSaving(false);
    }
  };

  if (!canRead) {
    return (
      <p className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
        Banquet Image Management requires banquet.read or banquet.images.manage permission.
      </p>
    );
  }

  return (
    <section aria-labelledby="banquet-image-management-title" className="space-y-6">
      <header className="rounded-2xl border border-[var(--color-border-warm)] bg-white/50 p-5">
        <p className="text-xs uppercase tracking-[0.16em] text-[var(--color-gold)]">Hotel media</p>
        <h2 id="banquet-image-management-title" className="mt-2 text-2xl font-semibold">
          Banquet Image Management
        </h2>
        <p className="mt-2 text-sm text-[var(--color-text-primary)]/70">
          Hall images are linked to banquet halls and used in their public listings.
        </p>
      </header>

      {loadingHalls ? <p role="status">Loading banquet halls…</p> : null}
      {!loadingHalls && halls.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[var(--color-border-warm)] p-6 text-sm">
          No banquet halls found. Create a hall in Banquet Management first.
        </div>
      ) : null}

      {halls.length > 0 ? (
        <>
          <div className="flex flex-wrap gap-2" role="tablist" aria-label="Banquet halls">
            {halls.map((hall) => (
              <button
                key={hall.id}
                type="button"
                role="tab"
                aria-selected={hall.id === hallId}
                onClick={() => {
                  setHallId(hall.id);
                  setFeedback(null);
                  setError(null);
                }}
                className={`rounded-full border px-4 py-2 text-sm ${
                  hall.id === hallId
                    ? "border-[#051838] bg-[#051838] text-white"
                    : "border-[var(--color-border-warm)] bg-white/60 text-[#051838]"
                }`}
              >
                {hall.name}
              </button>
            ))}
          </div>

          {selectedHall && canManage ? (
            <div className="grid gap-3 rounded-xl border border-[var(--color-border-warm)] bg-white/50 p-4 md:grid-cols-2">
              <h3 className="text-lg font-semibold md:col-span-2">Add to {selectedHall.name}</h3>
              <label className="grid gap-1 text-sm">
                Image URL
                <input
                  type="url"
                  value={imageUrl}
                  onChange={(event) => {
                    setImageUrl(event.target.value);
                    if (event.target.value) setImageFile(null);
                  }}
                  placeholder="https://example.com/banquet.webp"
                  disabled={saving}
                  className="rounded-lg border border-[var(--color-border-warm)] bg-white px-3 py-2"
                />
              </label>
              <label className="grid gap-1 text-sm">
                Or upload an image
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/avif"
                  onChange={(event) => {
                    setImageFile(event.currentTarget.files?.[0] ?? null);
                    if (event.currentTarget.files?.[0]) setImageUrl("");
                  }}
                  disabled={saving}
                  className="rounded-lg border border-[var(--color-border-warm)] bg-white px-3 py-2"
                />
              </label>
              <label className="grid gap-1 text-sm md:col-span-2">
                Alt text
                <input
                  value={altText}
                  onChange={(event) => setAltText(event.target.value)}
                  maxLength={500}
                  disabled={saving}
                  className="rounded-lg border border-[var(--color-border-warm)] bg-white px-3 py-2"
                />
              </label>
              <button
                type="button"
                onClick={() => void addImage()}
                disabled={saving || (!imageFile && !imageUrl.trim())}
                className="rounded-lg bg-[#051838] px-4 py-2 text-sm text-white disabled:opacity-50 md:justify-self-start"
              >
                {saving ? "Saving…" : "Add image"}
              </button>
            </div>
          ) : null}

          {loadingImages ? <p role="status">Loading images…</p> : null}
          {!loadingImages && images.length === 0 ? (
            <p className="rounded-xl border border-dashed border-[var(--color-border-warm)] p-6 text-sm">
              No images are linked to {selectedHall?.name ?? "this hall"} yet.
            </p>
          ) : null}

          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {images.map((image) => (
              <article key={image.id} className="overflow-hidden rounded-xl border bg-white/70">
                <div className="aspect-[4/3] bg-[#051838]/5">
                  {image.url ? (
                    <img
                      src={apiResourceUrl(image.url)}
                      alt={image.alt_text || `${selectedHall?.name ?? "Banquet hall"} image`}
                      className="size-full object-cover"
                    />
                  ) : (
                    <div className="flex size-full items-center justify-center text-sm">Image unavailable</div>
                  )}
                </div>
                <div className="space-y-3 p-4">
                  {editingId === image.id && draft ? (
                    <>
                      <label className="grid gap-1 text-sm">
                        Alt text
                        <input
                          value={draft.alt_text}
                          maxLength={500}
                          onChange={(event) => setDraft({ ...draft, alt_text: event.target.value })}
                          className="rounded border px-2 py-1"
                        />
                      </label>
                      <label className="grid gap-1 text-sm">
                        Image category
                        <select
                          value={draft.image_category}
                          onChange={(event) =>
                            setDraft({
                              ...draft,
                              image_category: event.target.value as HallImage["image_category"],
                            })
                          }
                          className="rounded border px-2 py-1"
                        >
                          <option value="gallery">Gallery (public)</option>
                          <option value="reference">Reference</option>
                        </select>
                      </label>
                      <label className="grid gap-1 text-sm">
                        Display order
                        <input
                          type="number"
                          min={0}
                          value={draft.display_order}
                          onChange={(event) =>
                            setDraft({ ...draft, display_order: Number(event.target.value) })
                          }
                          className="rounded border px-2 py-1"
                        />
                      </label>
                      <label className="flex items-center gap-2 text-sm">
                        <input
                          type="checkbox"
                          checked={draft.is_primary}
                          onChange={(event) => setDraft({ ...draft, is_primary: event.target.checked })}
                        />
                        Primary image
                      </label>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => void saveEdit(image.id)}
                          disabled={saving}
                          className="rounded bg-[#051838] px-3 py-1.5 text-xs text-white"
                        >
                          Save changes
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingId(null);
                            setDraft(null);
                          }}
                          className="rounded border px-3 py-1.5 text-xs"
                        >
                          Cancel
                        </button>
                      </div>
                    </>
                  ) : (
                    <>
                      <p className="text-sm font-medium">{image.alt_text || "No alt text"}</p>
                      <p className="text-xs text-[#46536b]">
                        {image.image_category === "gallery" ? "Public gallery" : "Reference image"}
                        {image.is_primary ? " · Primary" : ""}{` · Order ${image.display_order}`}
                      </p>
                      {canManage ? (
                        <div className="flex gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingId(image.id);
                              setDraft({
                                image_category: image.image_category,
                                alt_text: image.alt_text,
                                display_order: image.display_order,
                                is_primary: image.is_primary,
                              });
                            }}
                            className="rounded border px-3 py-1.5 text-xs"
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => void deleteImage(image)}
                            disabled={saving}
                            className="rounded border border-red-200 px-3 py-1.5 text-xs text-red-700"
                          >
                            Delete
                          </button>
                        </div>
                      ) : null}
                    </>
                  )}
                </div>
              </article>
            ))}
          </div>
        </>
      ) : null}

      {error ? <p role="alert" className="rounded-xl bg-red-50 p-4 text-sm text-red-900">{error}</p> : null}
      {feedback ? <p role="status" className="rounded-xl bg-green-50 p-4 text-sm text-green-900">{feedback}</p> : null}
    </section>
  );
}
