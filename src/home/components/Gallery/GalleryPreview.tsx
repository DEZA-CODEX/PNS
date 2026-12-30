import { useEffect, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import { ArrowUpRight } from "lucide-react";
import { apiResourceUrl } from "@/lib/api-client";
import { useRoomImages } from "@/hooks/useRoomImages";
import { useDiningImages } from "@/hooks/useDiningImages";
import { DINING_TYPE_LABELS, ROOM_TYPE_LABELS } from "@/types/roomImages";
import type { RoomImage } from "@/types/roomImages";
import { diningImageRepository } from "@/services/roomImageRepository";
import { gallery } from "@/home/data/homeData";

type GalleryPreviewItem =
  | {
      kind: "vajra-carousel";
      id: string;
      images: RoomImage[];
      label: string;
      title: string;
      category: string;
    }
  | {
      kind: "image";
      id: string;
      src: string;
      label: string;
      title: string;
      category: string;
      source: "room" | "dining" | "static";
    };

function getGalleryPreviewLayout(index: number, itemCount: number) {
  if (itemCount === 1) return "lg:col-span-12";
  if (index === 0) return "lg:col-span-7 lg:row-span-2";
  if (index === 1) {
    return itemCount === 2 ? "lg:col-span-5 lg:row-span-2" : "lg:col-span-5";
  }
  if (index === 2) return "lg:col-span-5";

  const remainingItems = itemCount - 3;
  if (remainingItems === 1) return "lg:col-span-12";
  if (remainingItems === 2) return "lg:col-span-6";
  return "lg:col-span-4";
}

function VajraRoomCarousel({ images }: { images: RoomImage[] }) {
  const [activeIndex, setActiveIndex] = useState(0);
  const [failedImageIds, setFailedImageIds] = useState<Set<string>>(() => new Set());
  const availableImages = images.filter((image) => !failedImageIds.has(image.id));
  const currentIndex = availableImages.length ? activeIndex % availableImages.length : 0;

  useEffect(() => {
    if (
      availableImages.length < 2 ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      return;
    }

    const intervalId = window.setInterval(() => {
      setActiveIndex((index) => (index + 1) % availableImages.length);
    }, 3000);
    return () => window.clearInterval(intervalId);
  }, [availableImages.length]);

  return (
    <div className="relative size-full overflow-hidden bg-[#051838]/5">
      {availableImages.map((image, index) => (
        <img
          key={image.id}
          src={apiResourceUrl(image.url)}
          alt={index === currentIndex ? image.altText : ""}
          aria-hidden={index !== currentIndex}
          width="1200"
          height="800"
          loading="eager"
          decoding="async"
          onError={() => {
            setFailedImageIds((current) => new Set(current).add(image.id));
            if (process.env.NODE_ENV === "development") {
              console.error(`Vajra room image failed to load (${image.filename}): ${image.url}`);
            }
          }}
          className={`absolute inset-0 size-full object-cover transition-[opacity,transform] duration-700 ease-in-out group-hover:scale-[1.02] ${
            index === currentIndex ? "z-10 opacity-100" : "pointer-events-none z-0 opacity-0"
          }`}
        />
      ))}
      {availableImages.length === 0 ? (
        <div className="absolute inset-0 flex items-center justify-center px-4 text-center text-sm text-[#46536b]">
          Vajra room images are temporarily unavailable.
        </div>
      ) : null}
    </div>
  );
}

const previewTiltRafMap = new WeakMap<HTMLElement, number>();

function handlePreviewMove(event: ReactPointerEvent<HTMLElement>) {
  if (event.pointerType !== "mouse") return;
  const target = event.currentTarget;
  const clientX = event.clientX;
  const clientY = event.clientY;
  if (previewTiltRafMap.has(target)) return;
  const rafId = window.requestAnimationFrame(() => {
    previewTiltRafMap.delete(target);
    const rect = target.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const relX = (clientX - rect.left) / rect.width;
    const relY = (clientY - rect.top) / rect.height;
    target.style.setProperty("--card-rx", `${((relY - 0.5) * -4).toFixed(2)}deg`);
    target.style.setProperty("--card-ry", `${((relX - 0.5) * 5).toFixed(2)}deg`);
    target.style.setProperty("--card-gx", `${(relX * 100).toFixed(1)}%`);
    target.style.setProperty("--card-gy", `${(relY * 100).toFixed(1)}%`);
  });
  previewTiltRafMap.set(target, rafId);
}

function resetPreviewMove(event: ReactPointerEvent<HTMLElement>) {
  const target = event.currentTarget;
  const pending = previewTiltRafMap.get(target);
  if (pending !== undefined) {
    window.cancelAnimationFrame(pending);
    previewTiltRafMap.delete(target);
  }
  target.style.setProperty("--card-rx", "0deg");
  target.style.setProperty("--card-ry", "0deg");
  target.style.setProperty("--card-gx", "50%");
  target.style.setProperty("--card-gy", "50%");
}

export function GalleryPreview() {
  const { images } = useRoomImages("gallery");
  const { images: diningImages } = useDiningImages("gallery");
  const vajraImages = images.filter((image) => image.roomType === "vajra");
  const roomPreviewItems: GalleryPreviewItem[] = [
    ...(vajraImages.length > 0
      ? [
          {
            kind: "vajra-carousel" as const,
            id: "vajra-room-carousel",
            images: vajraImages,
            label: `${ROOM_TYPE_LABELS.vajra} room`,
            title: ROOM_TYPE_LABELS.vajra,
            category: "ROOM",
          },
        ]
      : []),
    ...images
      .filter((image) => image.roomType !== "vajra")
      .slice(0, vajraImages.length > 0 ? 1 : 2)
      .map((image) => ({
        kind: "image" as const,
        id: image.id,
        src: image.url,
        label: `${ROOM_TYPE_LABELS[image.roomType]} room`,
        title: ROOM_TYPE_LABELS[image.roomType],
        category: "ROOM",
        source: "room" as const,
      })),
  ];
  const previewItems: GalleryPreviewItem[] = [
    ...roomPreviewItems,
    ...diningImages.slice(0, 2).map((image) => ({
      kind: "image" as const,
      id: image.id,
      src: image.url,
      label: `${DINING_TYPE_LABELS[image.diningType]} dining`,
      title: DINING_TYPE_LABELS[image.diningType],
      category: "DINING",
      source: "dining" as const,
    })),
    ...gallery.map((item) => ({
      kind: "image" as const,
      ...item,
      id: item.label,
      title: item.label,
      category: "SPACES",
      source: "static" as const,
    })),
  ];

  return (
    <section id="gallery" className="bg-[var(--color-surface-cool)] py-24 lg:py-32">
      <div className="mx-auto max-w-[1400px] px-6 lg:px-12">
        <div
          className="flex flex-col justify-between gap-6 border-b border-gold/30 pb-8 md:flex-row md:items-end"
          data-home-reveal
        >
          <div>
            <p className="eyebrow text-gold">Visual story · PNS Nakshatra</p>
            <h2 className="mt-3 font-display text-[clamp(2.5rem,6vw,5.2rem)] leading-[0.88] text-cream">
              See the <span className="italic text-gold">spaces.</span>
            </h2>
          </div>
          <a
            href="/gallery"
            className="luxury-button luxury-button-hover inline-flex w-fit items-center gap-2 px-6 py-3"
          >
            View full gallery <ArrowUpRight className="size-4" aria-hidden="true" />
          </a>
        </div>
        <div
          className="mt-10 grid grid-cols-1 gap-5 sm:grid-cols-2 lg:auto-rows-[16.5rem] lg:grid-cols-12 lg:gap-5"
          data-home-reveal
        >
          {previewItems.map((item, index) => (
            <figure
              key={item.id}
              onPointerMove={handlePreviewMove}
              onPointerLeave={resetPreviewMove}
              className={`gallery-card group relative min-w-0 overflow-hidden ${
                index === 0 ? "aspect-[16/8]" : index === 1 ? "aspect-[4/5]" : "aspect-[4/3]"
              } sm:aspect-[4/3] lg:aspect-auto ${getGalleryPreviewLayout(index, previewItems.length)}`}
            >
              <a
                href="/gallery"
                aria-label={`Explore ${item.title} in gallery`}
                className="absolute inset-0 z-30"
              />
              <div className="absolute inset-0 overflow-hidden bg-[#051838]">
                {item.kind === "vajra-carousel" ? (
                  <VajraRoomCarousel images={item.images} />
                ) : (
                  <img
                    src={apiResourceUrl(item.src)}
                    alt={item.label}
                    loading="lazy"
                    width="1200"
                    height="800"
                    onError={() => {
                      if (item.source === "dining") {
                        diningImageRepository.reportUnavailable(item.id);
                      }
                    }}
                    className="size-full object-cover transition-transform duration-[950ms] ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:scale-[1.06]"
                  />
                )}
              </div>
              <div
                aria-hidden="true"
                className="gallery-card-sheen pointer-events-none absolute inset-0 z-10"
              />
              <div
                aria-hidden="true"
                className="gallery-card-vignette pointer-events-none absolute inset-0 z-10"
              />
              <div
                aria-hidden="true"
                className="gallery-card-corners pointer-events-none absolute inset-3 z-20"
              />
              <div className="pointer-events-none absolute inset-x-4 top-4 z-20 flex items-center justify-between">
                <span className="gallery-card-index">{String(index + 1).padStart(2, "0")}</span>
                <span className="gallery-card-expand" aria-hidden="true">
                  <ArrowUpRight className="size-3.5" />
                </span>
              </div>
              <figcaption className="gallery-card-caption pointer-events-none absolute inset-x-6 bottom-6 z-20 md:inset-x-8 md:bottom-8">
                <p className="eyebrow text-gold">{item.category}</p>
                <h3 className="mt-2 font-display text-4xl leading-none text-[var(--color-ivory)] md:text-5xl">
                  {item.title}
                </h3>
              </figcaption>
            </figure>
          ))}
        </div>
      </div>
    </section>
  );
}
