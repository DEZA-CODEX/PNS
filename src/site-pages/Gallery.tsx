"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import Link from "next/link";
import {
  ArrowRight,
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  Grid3X3,
  LayoutGrid,
  Maximize2,
  Play,
  Sparkles,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";

import { Navbar } from "@/components/Navbar";
import { Footer } from "@/sections/Footer";
import { BookingPanel } from "@/components/BookingPanel";
import { pauseSmoothScroll, resumeSmoothScroll, smoothScrollTo } from "@/components/SmoothScroll";
import type { BookingDetails } from "@/home/components/Booking/BookingWidget";
import {
  fallbackDiningGalleryImages,
  fallbackRoomGalleryImages,
  galleryImages,
  type GalleryCategory,
  type GalleryImage,
} from "@/data/gallery";
import { useRoomImages } from "@/hooks/useRoomImages";
import { useDiningImages } from "@/hooks/useDiningImages";
import { useDialogAccessibility } from "@/hooks/useDialogAccessibility";
import { safePublicImageUrl } from "@/lib/utils";
import { DINING_TYPES, DINING_TYPE_LABELS, ROOM_TYPES, ROOM_TYPE_LABELS } from "@/types/roomImages";
import { diningImageRepository } from "@/services/roomImageRepository";

const categories: GalleryCategory[] = ["All", "Rooms", "Dining", "Hotel", "Events", "Exterior"];

type LayoutMode = "editorial" | "grid";
type LightboxDirection = "open" | "next" | "prev";

type GalleryChapter = {
  id: string;
  eyebrow: string;
  title: string;
  description: string;
  images: GalleryImage[];
};

const defaultBookingDetails: BookingDetails = {
  roomTypes: [],
  checkIn: "",
  checkOut: "",
  adults: 2,
  children: 0,
  rooms: 1,
  travelingForWork: false,
  travelingWithPets: false,
};

function formatCount(count: number) {
  return String(Math.max(0, count)).padStart(2, "0");
}

function formatIndex(index: number) {
  return formatCount(index + 1);
}

function getEditorialCardClass(index: number, total: number): string {
  if (total === 1) {
    return "sm:col-span-2 lg:col-span-12 aspect-[16/10] lg:aspect-[21/9]";
  }
  if (total === 2) {
    return index === 0
      ? "lg:col-span-7 aspect-[4/3] lg:aspect-[16/10]"
      : "lg:col-span-5 aspect-[4/3] lg:aspect-auto";
  }
  if (total === 3) {
    if (index === 0) {
      return "sm:col-span-2 lg:col-span-7 lg:row-span-2 aspect-[4/3] lg:aspect-auto lg:min-h-[34rem]";
    }
    return "lg:col-span-5 aspect-[16/10] lg:aspect-auto lg:min-h-[16.25rem]";
  }
  if (total === 4) {
    if (index === 0 || index === 3) {
      return "sm:col-span-2 lg:col-span-7 aspect-[16/10]";
    }
    return "lg:col-span-5 aspect-[4/3] lg:aspect-auto";
  }

  const remainder = total % 6;
  const lastRowStart = total - remainder;
  if (remainder === 1 && index === total - 1) {
    return "sm:col-span-2 lg:col-span-12 aspect-[16/10] lg:aspect-[21/9]";
  }
  if (remainder === 3 && index === total - 1) {
    return "sm:col-span-2 lg:col-span-12 aspect-[16/10] lg:aspect-[21/9]";
  }
  if (remainder === 4 && index >= lastRowStart + 2) {
    return "lg:col-span-6 aspect-[16/10]";
  }

  const pos = index % 6;
  if (pos === 0) return "sm:col-span-2 lg:col-span-7 aspect-[16/10]";
  if (pos === 1) return "lg:col-span-5 aspect-[4/3] lg:aspect-auto";
  if (pos === 5) return "sm:col-span-2 lg:col-span-12 aspect-[16/10] lg:aspect-[21/9]";
  return "lg:col-span-4 aspect-[4/3]";
}

const cardTiltRafMap = new WeakMap<HTMLElement, number>();

function handleCardPointerMove(event: ReactPointerEvent<HTMLButtonElement>) {
  if (event.pointerType !== "mouse") return;
  const target = event.currentTarget;
  const clientX = event.clientX;
  const clientY = event.clientY;
  if (cardTiltRafMap.has(target)) return;
  const rafId = window.requestAnimationFrame(() => {
    cardTiltRafMap.delete(target);
    const rect = target.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const relX = (clientX - rect.left) / rect.width;
    const relY = (clientY - rect.top) / rect.height;
    target.style.setProperty("--card-rx", `${((relY - 0.5) * -4.5).toFixed(2)}deg`);
    target.style.setProperty("--card-ry", `${((relX - 0.5) * 5.5).toFixed(2)}deg`);
    target.style.setProperty("--card-gx", `${(relX * 100).toFixed(1)}%`);
    target.style.setProperty("--card-gy", `${(relY * 100).toFixed(1)}%`);
  });
  cardTiltRafMap.set(target, rafId);
}

function resetCardPointer(event: ReactPointerEvent<HTMLButtonElement>) {
  const target = event.currentTarget;
  const pending = cardTiltRafMap.get(target);
  if (pending !== undefined) {
    window.cancelAnimationFrame(pending);
    cardTiltRafMap.delete(target);
  }
  target.style.setProperty("--card-rx", "0deg");
  target.style.setProperty("--card-ry", "0deg");
  target.style.setProperty("--card-gx", "50%");
  target.style.setProperty("--card-gy", "50%");
}

function CrosshairRow({ className = "" }: { className?: string }) {
  return (
    <div
      className={`gallery-crosshair-row pointer-events-none flex w-full items-center justify-between ${className}`}
      aria-hidden="true"
    >
      <span className="gallery-crosshair" />
      <span className="gallery-crosshair" />
      <span className="gallery-crosshair hidden sm:inline-block" />
      <span className="gallery-crosshair hidden md:inline-block" />
      <span className="gallery-crosshair" />
    </div>
  );
}

function GalleryCard({
  image,
  index,
  total,
  layoutMode,
  priority,
  onSelect,
  onImageError,
}: {
  image: GalleryImage;
  index: number;
  total: number;
  layoutMode: LayoutMode;
  priority: boolean;
  onSelect: (id: string) => void;
  onImageError: (image: GalleryImage) => void;
}) {
  const [loaded, setLoaded] = useState(false);
  const sizeClass =
    layoutMode === "editorial" ? getEditorialCardClass(index, total) : "aspect-[4/3] lg:col-span-4";
  const imgRefCallback = useCallback((node: HTMLImageElement | null) => {
    if (node?.complete && node.naturalWidth > 0) {
      setLoaded(true);
    }
  }, []);

  return (
    <button
      type="button"
      data-gallery-card
      onClick={() => onSelect(image.id)}
      onPointerMove={handleCardPointerMove}
      onPointerLeave={resetCardPointer}
      aria-label={`Open ${image.title}`}
      className={`gallery-card group relative block w-full overflow-hidden rounded-[1.5rem] text-left focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-gold ${sizeClass}`}
    >
      <div className="gallery-card-media absolute inset-0 overflow-hidden bg-[#051838]">
        <img
          ref={imgRefCallback}
          src={image.src}
          alt={image.alt}
          loading={priority ? "eager" : "lazy"}
          decoding="async"
          width={1400}
          height={980}
          onLoad={() => setLoaded(true)}
          onError={() => onImageError(image)}
          className={`gallery-card-img size-full object-cover ${loaded ? "is-loaded" : ""}`}
        />
      </div>

      <div className="gallery-card-sheen pointer-events-none absolute inset-0" aria-hidden="true" />
      <div
        className="gallery-card-vignette pointer-events-none absolute inset-0"
        aria-hidden="true"
      />
      <div
        className="gallery-card-corners pointer-events-none absolute inset-3.5"
        aria-hidden="true"
      />

      <div className="pointer-events-none absolute inset-x-4 top-4 z-10 flex items-center justify-between">
        <span className="gallery-card-index">{formatIndex(index)}</span>
        <span className="gallery-card-expand" aria-hidden="true">
          <Maximize2 className="size-3.5" />
        </span>
      </div>

      <div className="gallery-card-caption pointer-events-none absolute inset-x-5 bottom-5 z-10 sm:inset-x-6 sm:bottom-6">
        <div className="flex items-end justify-between gap-3">
          <div className="min-w-0">
            <p className="eyebrow text-[0.62rem] text-gold">{image.category}</p>
            <h3 className="mt-1.5 font-display text-2xl leading-[0.98] text-[var(--color-ivory)] sm:text-3xl">
              {image.title}
            </h3>
            {image.subtitle ? (
              <p className="gallery-card-subtitle mt-2 line-clamp-2 max-w-md text-xs leading-relaxed text-[var(--color-ivory)]/78">
                {image.subtitle}
              </p>
            ) : null}
          </div>
          <span
            className="gallery-card-view-pill hidden shrink-0 items-center gap-1.5 rounded-full border border-gold/50 bg-[#051838]/85 px-3 py-1 text-[0.6rem] font-semibold uppercase tracking-[0.14em] text-[var(--color-ivory)] sm:inline-flex"
            aria-hidden="true"
          >
            <span className="size-1.5 rounded-full bg-gold" />
            View
          </span>
        </div>
      </div>
    </button>
  );
}

function GalleryLightbox({
  images,
  activeIndex,
  direction,
  onClose,
  onNavigate,
  onSelectIndex,
  onImageError,
}: {
  images: GalleryImage[];
  activeIndex: number;
  direction: LightboxDirection;
  onClose: () => void;
  onNavigate: (step: number) => void;
  onSelectIndex: (index: number) => void;
  onImageError: (image: GalleryImage) => void;
}) {
  const activeImage = images[activeIndex];
  const dialogRef = useDialogAccessibility(Boolean(activeImage), onClose);
  const [zoomState, setZoomState] = useState<{
    imageId: string;
    zoomed: boolean;
    x: number;
    y: number;
  }>({ imageId: "", zoomed: false, x: 50, y: 50 });
  const swipeStartX = useRef<number | null>(null);
  const activeThumbRef = useRef<HTMLButtonElement | null>(null);

  const activeImageId = activeImage?.id ?? "";
  const zoomed = zoomState.imageId === activeImageId && zoomState.zoomed;
  const panOrigin =
    zoomState.imageId === activeImageId ? { x: zoomState.x, y: zoomState.y } : { x: 50, y: 50 };

  const toggleZoom = useCallback(() => {
    setZoomState((current) =>
      current.imageId === activeImageId && current.zoomed
        ? { imageId: activeImageId, zoomed: false, x: 50, y: 50 }
        : { imageId: activeImageId, zoomed: true, x: 50, y: 50 },
    );
  }, [activeImageId]);

  useEffect(() => {
    activeThumbRef.current?.scrollIntoView({
      behavior: "smooth",
      inline: "center",
      block: "nearest",
    });
  }, [activeIndex]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "ArrowRight") {
        event.preventDefault();
        onNavigate(1);
      } else if (event.key === "ArrowLeft") {
        event.preventDefault();
        onNavigate(-1);
      } else if (event.key === "+" || event.key === "=") {
        event.preventDefault();
        setZoomState({ imageId: activeImageId, zoomed: true, x: 50, y: 50 });
      } else if (event.key === "-") {
        event.preventDefault();
        setZoomState({ imageId: activeImageId, zoomed: false, x: 50, y: 50 });
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeImageId, onNavigate]);

  if (!activeImage) return null;

  const stageAnimationClass =
    direction === "next"
      ? "gallery-lightbox-stage-next"
      : direction === "prev"
        ? "gallery-lightbox-stage-prev"
        : "gallery-lightbox-stage-open";

  return (
    <div
      className="gallery-lightbox"
      data-lenis-prevent
      onClick={onClose}
      onPointerDown={(event) => {
        if (event.pointerType === "touch") {
          swipeStartX.current = event.clientX;
        }
      }}
      onPointerUp={(event) => {
        if (swipeStartX.current === null || zoomed) return;
        const delta = event.clientX - swipeStartX.current;
        swipeStartX.current = null;
        if (Math.abs(delta) > 45) {
          onNavigate(delta < 0 ? 1 : -1);
        }
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={`${activeImage.title} image viewer`}
        tabIndex={-1}
        className="gallery-lightbox-shell"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="gallery-lightbox-hud">
          <div className="flex items-center gap-4">
            <span className="eyebrow text-gold">
              {formatIndex(activeIndex)} / {formatCount(images.length)}
            </span>
            <span className="hidden h-3 w-px bg-gold/40 sm:inline-block" aria-hidden="true" />
            <span className="eyebrow hidden text-[var(--color-ivory)]/75 sm:inline">
              {activeImage.category}
            </span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={toggleZoom}
              className="gallery-lightbox-control"
              aria-label={zoomed ? "Zoom out" : "Zoom in"}
              aria-pressed={zoomed}
            >
              {zoomed ? <ZoomOut className="size-4" /> : <ZoomIn className="size-4" />}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="gallery-lightbox-control"
              aria-label="Close gallery"
            >
              <X className="size-5" />
            </button>
          </div>
        </header>

        <div className="gallery-lightbox-body">
          {images.length > 1 ? (
            <button
              type="button"
              className="gallery-lightbox-nav gallery-lightbox-prev"
              onClick={() => onNavigate(-1)}
              aria-label="Previous image"
            >
              <ChevronLeft className="size-6" />
            </button>
          ) : null}

          <figure key={activeImage.id} className={`gallery-lightbox-figure ${stageAnimationClass}`}>
            <div
              className={`gallery-lightbox-frame rounded-[1.25rem] ${zoomed ? "is-zoomed" : ""}`}
              onClick={toggleZoom}
              onPointerMove={(event) => {
                if (!zoomed || event.pointerType !== "mouse") return;
                const rect = event.currentTarget.getBoundingClientRect();
                if (!rect.width || !rect.height) return;
                setZoomState({
                  imageId: activeImageId,
                  zoomed: true,
                  x: Math.min(100, Math.max(0, ((event.clientX - rect.left) / rect.width) * 100)),
                  y: Math.min(100, Math.max(0, ((event.clientY - rect.top) / rect.height) * 100)),
                });
              }}
            >
              <img
                src={activeImage.src}
                alt={activeImage.alt}
                onError={() => onImageError(activeImage)}
                {...(zoomed
                  ? {
                      style: {
                        transform: "scale(1.65)",
                        transformOrigin: `${panOrigin.x}% ${panOrigin.y}%`,
                      },
                    }
                  : {})}
              />
            </div>

            <figcaption className="gallery-lightbox-caption">
              <div>
                <span className="eyebrow text-gold">{activeImage.category}</span>
                <strong className="mt-1 block">{activeImage.title}</strong>
              </div>
              <p className="max-w-xl text-xs leading-relaxed text-[var(--color-ivory)]/70 sm:text-sm">
                {activeImage.subtitle ?? activeImage.alt}
              </p>
            </figcaption>
          </figure>

          {images.length > 1 ? (
            <button
              type="button"
              className="gallery-lightbox-nav gallery-lightbox-next"
              onClick={() => onNavigate(1)}
              aria-label="Next image"
            >
              <ChevronRight className="size-6" />
            </button>
          ) : null}
        </div>

        {images.length > 1 ? (
          <div className="gallery-filmstrip" role="listbox" aria-label="Gallery thumbnails">
            {images.map((item, index) => {
              const isSelected = index === activeIndex;
              return (
                <button
                  key={item.id}
                  ref={isSelected ? activeThumbRef : null}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  aria-label={`View ${item.title}`}
                  onClick={() => onSelectIndex(index)}
                  className={`gallery-filmstrip-thumb rounded-lg ${isSelected ? "is-active" : ""}`}
                >
                  <img src={item.src} alt="" loading="lazy" decoding="async" />
                </button>
              );
            })}
          </div>
        ) : null}
      </div>
    </div>
  );
}

export function Gallery() {
  const [category, setCategory] = useState<GalleryCategory>("All");
  const [layoutMode, setLayoutMode] = useState<LayoutMode>("editorial");
  const [activeId, setActiveId] = useState<string | null>(null);
  const [lightboxDirection, setLightboxDirection] = useState<LightboxDirection>("open");
  const [booking, setBooking] = useState(false);
  const [reelIndex, setReelIndex] = useState(0);
  const [reelPaused, setReelPaused] = useState(false);

  const pageRef = useRef<HTMLDivElement>(null);
  const morphSectionRef = useRef<HTMLElement>(null);
  const collectionRef = useRef<HTMLDivElement>(null);
  const kineticGridRef = useRef<HTMLDivElement>(null);
  const hasInteractedFilterRef = useRef(false);

  const { images: roomGalleryImages } = useRoomImages("gallery");
  const { images: diningGalleryImages } = useDiningImages("gallery");

  const sourceSignature = useMemo(
    () =>
      `${roomGalleryImages.map((image) => image.id).join(",")}::${diningGalleryImages.map((image) => image.id).join(",")}`,
    [roomGalleryImages, diningGalleryImages],
  );
  const [failedState, setFailedState] = useState<{ key: string; ids: string[] }>({
    key: "",
    ids: [],
  });
  const failedIds = useMemo(
    () => new Set(failedState.key === sourceSignature ? failedState.ids : []),
    [failedState, sourceSignature],
  );

  const roomImages = useMemo<GalleryImage[]>(() => {
    const managed = roomGalleryImages.flatMap((image) => {
      if (failedIds.has(image.id)) return [];
      const src = safePublicImageUrl(image.url);
      if (!src) return [];
      return [
        {
          id: image.id,
          src,
          title: `${ROOM_TYPE_LABELS[image.roomType]} room`,
          subtitle: image.altText,
          category: "Rooms" as const,
          alt: image.altText,
          roomType: image.roomType,
        },
      ];
    });
    if (managed.length > 0) return managed;
    return fallbackRoomGalleryImages.filter((image) => !failedIds.has(image.id));
  }, [roomGalleryImages, failedIds]);

  const diningImages = useMemo<GalleryImage[]>(() => {
    const managed = diningGalleryImages.flatMap((image) => {
      if (failedIds.has(image.id)) return [];
      const src = safePublicImageUrl(image.url);
      if (!src) return [];
      return [
        {
          id: image.id,
          src,
          title: `${DINING_TYPE_LABELS[image.diningType]} dining`,
          subtitle: image.altText,
          category: "Dining" as const,
          alt: image.altText,
          diningType: image.diningType,
        },
      ];
    });
    if (managed.length > 0) return managed;
    return fallbackDiningGalleryImages.filter((image) => !failedIds.has(image.id));
  }, [diningGalleryImages, failedIds]);

  const staticImages = useMemo<GalleryImage[]>(
    () => galleryImages.filter((image) => !failedIds.has(image.id)),
    [failedIds],
  );

  const allImages = useMemo<GalleryImage[]>(
    () => [...roomImages, ...diningImages, ...staticImages],
    [roomImages, diningImages, staticImages],
  );

  const categoryCounts = useMemo<Record<GalleryCategory, number>>(() => {
    const counts: Record<GalleryCategory, number> = {
      All: allImages.length,
      Rooms: 0,
      Dining: 0,
      Hotel: 0,
      Events: 0,
      Exterior: 0,
    };
    for (const image of allImages) {
      counts[image.category] += 1;
    }
    return counts;
  }, [allImages]);

  const visibleImages = useMemo(
    () =>
      category === "All" ? allImages : allImages.filter((image) => image.category === category),
    [allImages, category],
  );

  const chapters = useMemo<GalleryChapter[]>(() => {
    const list: GalleryChapter[] = [];
    const includeRooms = category === "All" || category === "Rooms";
    const includeDining = category === "All" || category === "Dining";

    if (includeRooms) {
      for (const roomType of ROOM_TYPES) {
        const group = visibleImages.filter((image) => image.roomType === roomType);
        if (group.length > 0) {
          list.push({
            id: `chapter-room-${roomType}`,
            eyebrow: "Accommodations",
            title: ROOM_TYPE_LABELS[roomType],
            description: "Quiet textures, balanced light, and considered comfort.",
            images: group,
          });
        }
      }
    }

    if (includeDining) {
      for (const diningType of DINING_TYPES) {
        const group = visibleImages.filter((image) => image.diningType === diningType);
        if (group.length > 0) {
          list.push({
            id: `chapter-dining-${diningType}`,
            eyebrow: "Culinary Spaces",
            title: DINING_TYPE_LABELS[diningType],
            description: "Distinct atmospheres from pure vegetarian heritage to rooftop evenings.",
            images: group,
          });
        }
      }
    }

    const otherImages = visibleImages.filter(
      (image) => image.roomType === undefined && image.diningType === undefined,
    );
    if (otherImages.length > 0) {
      list.push({
        id: `chapter-spaces-${category.toLowerCase()}`,
        eyebrow: category === "All" ? "Architecture & Occasions" : category,
        title: category === "All" ? "Spaces & Gatherings" : category,
        description: "Evening facades, arrival geometry, and halls shaped for celebration.",
        images: otherImages,
      });
    }

    return list;
  }, [category, visibleImages]);

  const reelSlides = useMemo<GalleryImage[]>(() => {
    const picks: GalleryImage[] = [];
    const pushUnique = (item: GalleryImage | undefined) => {
      if (item && !picks.some((existing) => existing.id === item.id)) {
        picks.push(item);
      }
    };
    pushUnique(staticImages[0]);
    pushUnique(roomImages[0]);
    pushUnique(diningImages[0]);
    pushUnique(staticImages[1]);
    pushUnique(staticImages[2]);
    return picks.length > 0 ? picks : galleryImages;
  }, [staticImages, roomImages, diningImages]);

  const safeReelIndex = reelSlides.length > 0 ? reelIndex % reelSlides.length : 0;
  const activeReelSlide = reelSlides[safeReelIndex];

  const activeIndex = visibleImages.findIndex((image) => image.id === activeId);
  const activeImage = activeIndex >= 0 ? (visibleImages[activeIndex] ?? null) : null;

  const openLightbox = useCallback((id: string) => {
    setLightboxDirection("open");
    setActiveId(id);
  }, []);

  const closeLightbox = useCallback(() => {
    setActiveId(null);
  }, []);

  const navigateLightbox = useCallback(
    (step: number) => {
      if (!visibleImages.length) return;
      const current = activeIndex >= 0 ? activeIndex : 0;
      const nextIndex = (current + step + visibleImages.length) % visibleImages.length;
      const target = visibleImages[nextIndex];
      if (!target) return;
      setLightboxDirection(step >= 0 ? "next" : "prev");
      setActiveId(target.id);
    },
    [activeIndex, visibleImages],
  );

  const selectLightboxIndex = useCallback(
    (nextIndex: number) => {
      const target = visibleImages[nextIndex];
      if (!target) return;
      setLightboxDirection(nextIndex >= activeIndex ? "next" : "prev");
      setActiveId(target.id);
    },
    [activeIndex, visibleImages],
  );

  const handleImageError = useCallback(
    (image: GalleryImage) => {
      setFailedState((current) => {
        const ids = current.key === sourceSignature ? current.ids : [];
        if (ids.includes(image.id)) return current;
        return { key: sourceSignature, ids: [...ids, image.id] };
      });
      if (image.diningType && !image.id.startsWith("fallback-")) {
        diningImageRepository.reportUnavailable(image.id);
      }
      setActiveId((current) => {
        if (current !== image.id) return current;
        const failedIndex = visibleImages.findIndex((item) => item.id === image.id);
        const remaining = visibleImages.filter((item) => item.id !== image.id);
        if (remaining.length === 0) return null;
        const nextItem = remaining[failedIndex >= 0 ? failedIndex % remaining.length : 0];
        return nextItem?.id ?? null;
      });
    },
    [sourceSignature, visibleImages],
  );

  // Pause global Lenis & lock scroll while Lightbox is open
  useEffect(() => {
    if (!activeImage) return;
    pauseSmoothScroll();
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      resumeSmoothScroll();
      document.body.style.overflow = previousOverflow;
    };
  }, [activeImage]);

  // Showcase reel crossfade timer (only while hero morph section is visible)
  useEffect(() => {
    const section = morphSectionRef.current;
    if (
      !section ||
      reelSlides.length < 2 ||
      reelPaused ||
      Boolean(activeImage) ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      return;
    }

    let inView = true;
    const observer = new IntersectionObserver(
      (entries) => {
        inView = entries[0]?.isIntersecting ?? false;
      },
      { threshold: 0 },
    );
    observer.observe(section);

    const timer = window.setInterval(() => {
      if (inView) {
        setReelIndex((current) => (current + 1) % reelSlides.length);
      }
    }, 3600);

    return () => {
      observer.disconnect();
      window.clearInterval(timer);
    };
  }, [reelSlides.length, reelPaused, activeImage]);

  // Lusion-inspired Scroll-Morph Hero, Sculptural Ribbon Draw & Editorial Split Choreography
  useEffect(() => {
    const root = pageRef.current;
    const morphSection = morphSectionRef.current;
    if (!root || !morphSection) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    gsap.registerPlugin(ScrollTrigger);
    const mm = gsap.matchMedia();

    // Desktop pinned Lusion scroll-morph timeline (full showcase -> 3D tilted curved glide -> editorial split)
    mm.add(
      "(min-width: 1024px)",
      () => {
        // Prepare sculptural ribbon paths with exact SVG length
        const ribbonPaths = gsap.utils.toArray<SVGPathElement>("[data-lusion-ribbon-path]", root);
        ribbonPaths.forEach((path) => {
          const length = path.getTotalLength();
          gsap.set(path, {
            strokeDasharray: length,
            strokeDashoffset: length,
          });
        });

        // Guarantee editorial layer is completely hidden at scroll = 0 (zero overlap on hero reel)
        gsap.set("[data-lusion-editorial-stage]", { autoAlpha: 0 });
        gsap.set("[data-lusion-headline-line]", { yPercent: 115, autoAlpha: 0 });
        gsap.set("[data-lusion-editorial-copy]", { y: 32, autoAlpha: 0 });
        gsap.set("[data-lusion-settled-badge]", { y: 14, autoAlpha: 0 });

        const tl = gsap.timeline({
          scrollTrigger: {
            trigger: morphSection,
            start: "top top",
            end: "bottom bottom",
            scrub: 0.65,
            invalidateOnRefresh: true,
          },
        });

        // 1. Split & dissolve centered "VIEW [▶] REEL" hero overlay
        tl.to(
          "[data-lusion-word-left]",
          { x: -75, autoAlpha: 0, duration: 0.24, ease: "power2.in" },
          0,
        )
          .to(
            "[data-lusion-word-right]",
            { x: 75, autoAlpha: 0, duration: 0.24, ease: "power2.in" },
            0,
          )
          .to(
            "[data-lusion-play-pill]",
            { scale: 0.6, autoAlpha: 0, duration: 0.24, ease: "power2.in" },
            0.02,
          )
          .to(
            "[data-lusion-reel-meta]",
            { autoAlpha: 0, y: 14, duration: 0.22, ease: "power2.in" },
            0,
          )

          // 2. Sculptural dual ribbon sweeps organically around the card without crossing copy
          .to(
            ribbonPaths,
            {
              strokeDashoffset: 0,
              stagger: 0.04,
              duration: 0.85,
              ease: "none",
            },
            0.06,
          )
          .fromTo("[data-lusion-ribbon-wrap]", { y: 28 }, { y: -16, duration: 1, ease: "none" }, 0)

          // 3. Signature Lusion 3D perspective warp & glide cleanly into bottom-left editorial slot
          .to(
            "[data-lusion-media-plane]",
            {
              keyframes: [
                {
                  scale: 0.72,
                  xPercent: -10,
                  yPercent: 12,
                  rotationX: 11,
                  rotationY: -10,
                  rotation: -3,
                  borderRadius: "2.35rem",
                  duration: 0.44,
                  ease: "power2.inOut",
                },
                {
                  scale: 0.44,
                  xPercent: -26,
                  yPercent: 24,
                  rotationX: 0,
                  rotationY: 0,
                  rotation: 0,
                  borderRadius: "1.65rem",
                  duration: 0.54,
                  ease: "power3.out",
                },
              ],
            },
            0.04,
          )

          // Subtle scale breathe on the image inside the morphing plane
          .fromTo(
            "[data-lusion-media-inner]",
            { scale: 1.08 },
            { scale: 1, duration: 1, ease: "power2.out" },
            0,
          )

          // 4. Turn editorial container on ONLY after media plane has shrunk clear of the headline area
          .to("[data-lusion-editorial-stage]", { autoAlpha: 1, duration: 0.08 }, 0.42)

          // 5. Reveal crisp 2-line masked headline ("Timeless Spaces," / "Brought to Light.")
          .to(
            "[data-lusion-headline-line]",
            {
              yPercent: 0,
              autoAlpha: 1,
              stagger: 0.09,
              duration: 0.38,
              ease: "power3.out",
            },
            0.44,
          )

          // 6. Reveal right-side editorial story & magnetic dot-pill CTAs
          .to(
            "[data-lusion-editorial-copy]",
            { y: 0, autoAlpha: 1, stagger: 0.08, duration: 0.36, ease: "power3.out" },
            0.54,
          )

          // 7. Subtle accent badge on the settled bottom-left showcase frame
          .to(
            "[data-lusion-settled-badge]",
            { y: 0, autoAlpha: 1, duration: 0.25, ease: "power2.out" },
            0.74,
          );
      },
      root,
    );

    // Mobile / Tablet sleek non-pinned scroll choreography
    mm.add(
      "(max-width: 1023px)",
      () => {
        const ribbonPaths = gsap.utils.toArray<SVGPathElement>("[data-lusion-ribbon-path]", root);
        ribbonPaths.forEach((path) => {
          const length = path.getTotalLength();
          gsap.set(path, {
            strokeDasharray: length,
            strokeDashoffset: length,
          });
        });

        gsap.to(ribbonPaths, {
          strokeDashoffset: 0,
          duration: 1.2,
          stagger: 0.12,
          ease: "power2.out",
          scrollTrigger: {
            trigger: morphSection,
            start: "top 65%",
            once: true,
          },
        });

        gsap.fromTo(
          "[data-lusion-headline-line]",
          { yPercent: 105, autoAlpha: 0 },
          {
            yPercent: 0,
            autoAlpha: 1,
            stagger: 0.12,
            duration: 0.85,
            ease: "power3.out",
            scrollTrigger: {
              trigger: "[data-lusion-editorial-stage]",
              start: "top 82%",
              once: true,
            },
          },
        );

        gsap.fromTo(
          "[data-lusion-editorial-copy]",
          { y: 24, autoAlpha: 0 },
          {
            y: 0,
            autoAlpha: 1,
            stagger: 0.1,
            duration: 0.8,
            ease: "power3.out",
            scrollTrigger: {
              trigger: "[data-lusion-editorial-stage]",
              start: "top 78%",
              once: true,
            },
          },
        );
      },
      root,
    );

    const ctx = gsap.context(() => {
      // Lower collection & editorial showcase sweeping Lusion looping ribbon (scroll-scrubbed up & down)
      const lowerRibbonPaths = gsap.utils.toArray<SVGPathElement>(
        "[data-lusion-lower-ribbon-path]",
        root,
      );
      const lowerSection = root.querySelector<HTMLElement>("[data-lusion-lower-ribbon-section]");
      if (lowerSection && lowerRibbonPaths.length > 0) {
        lowerRibbonPaths.forEach((path) => {
          const length = path.getTotalLength();
          gsap.set(path, {
            strokeDasharray: length,
            strokeDashoffset: length,
          });
        });

        const lowerTl = gsap.timeline({
          scrollTrigger: {
            trigger: lowerSection,
            start: "top 88%",
            end: "bottom 35%",
            scrub: 0.75,
            invalidateOnRefresh: true,
          },
        });

        lowerTl
          .to(
            lowerRibbonPaths,
            {
              strokeDashoffset: 0,
              stagger: 0.03,
              duration: 1,
              ease: "none",
            },
            0,
          )
          .fromTo(
            "[data-lusion-lower-ribbon-svg]",
            { y: -30 },
            { y: 36, duration: 1, ease: "none" },
            0,
          );
      }

      // Collection background subtle weave ribbon behind gallery cards
      const collectionRibbonPaths = gsap.utils.toArray<SVGPathElement>(
        "[data-collection-ribbon-path]",
        root,
      );
      const collectionSection = root.querySelector<HTMLElement>("#collection");
      if (collectionSection && collectionRibbonPaths.length > 0) {
        collectionRibbonPaths.forEach((path) => {
          const length = path.getTotalLength();
          gsap.set(path, {
            strokeDasharray: length,
            strokeDashoffset: length,
          });
        });

        gsap.to(collectionRibbonPaths, {
          strokeDashoffset: 0,
          stagger: 0.04,
          ease: "none",
          scrollTrigger: {
            trigger: collectionSection,
            start: "top 80%",
            end: "bottom 40%",
            scrub: 0.7,
            invalidateOnRefresh: true,
          },
        });
      }

      // Lower editorial statement line-by-line masked reveal & sculpted frame scale-in
      const lowerLines = gsap.utils.toArray<HTMLElement>("[data-lusion-lower-line]", root);
      if (lowerLines.length > 0) {
        gsap.fromTo(
          lowerLines,
          { yPercent: 108, autoAlpha: 0 },
          {
            yPercent: 0,
            autoAlpha: 1,
            stagger: 0.1,
            duration: 0.85,
            ease: "power3.out",
            scrollTrigger: {
              trigger: "[data-lusion-lower-heading]",
              start: "top 84%",
              once: true,
            },
          },
        );
      }

      const lowerShowcaseFrame = root.querySelector<HTMLElement>("[data-lusion-lower-frame]");
      if (lowerShowcaseFrame) {
        gsap.fromTo(
          lowerShowcaseFrame,
          { y: 42, scale: 0.93, autoAlpha: 0 },
          {
            y: 0,
            scale: 1,
            autoAlpha: 1,
            duration: 0.95,
            ease: "power3.out",
            scrollTrigger: {
              trigger: lowerShowcaseFrame,
              start: "top 86%",
              once: true,
            },
          },
        );
      }

      const lowerStoryItems = gsap.utils.toArray<HTMLElement>("[data-lusion-lower-copy]", root);
      if (lowerStoryItems.length > 0) {
        gsap.fromTo(
          lowerStoryItems,
          { y: 26, autoAlpha: 0 },
          {
            y: 0,
            autoAlpha: 1,
            stagger: 0.1,
            duration: 0.8,
            ease: "power3.out",
            scrollTrigger: {
              trigger: "[data-lusion-lower-story]",
              start: "top 84%",
              once: true,
            },
          },
        );
      }

      // Closing CTA band reveal
      gsap.utils.toArray<HTMLElement>("[data-gallery-cta]").forEach((element) => {
        gsap.fromTo(
          element,
          { y: 30, autoAlpha: 0 },
          {
            y: 0,
            autoAlpha: 1,
            duration: 0.9,
            ease: "power3.out",
            scrollTrigger: { trigger: element, start: "top 88%", once: true },
          },
        );
      });

    }, root);

    ScrollTrigger.refresh();

    return () => {
      mm.revert();
      ctx.revert();
    };
  }, []);

  const hasChapters = chapters.length > 0;
  useEffect(() => {
    const gridEl = kineticGridRef.current;
    if (!hasChapters || !gridEl || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      return;
    }
    gsap.registerPlugin(ScrollTrigger);
    const skewTo = gsap.quickTo(gridEl, "skewY", {
      duration: 0.45,
      ease: "power3.out",
    });
    const trigger = ScrollTrigger.create({
      trigger: gridEl,
      start: "top bottom",
      end: "bottom top",
      onUpdate: (self) => {
        const rawSkew = self.getVelocity() / -650;
        const clamped = Math.max(-2.2, Math.min(2.2, rawSkew));
        skewTo(clamped);
      },
      onLeave: () => skewTo(0),
      onLeaveBack: () => skewTo(0),
    });
    return () => {
      trigger.kill();
      gsap.set(gridEl, { clearProps: "skewY" });
    };
  }, [hasChapters]);

  // Exhibition chapter & card reveals (pure GPU transform + opacity — zero lag)
  const visibleSignature = useMemo(
    () => visibleImages.map((item) => item.id).join("|"),
    [visibleImages],
  );

  useEffect(() => {
    const container = collectionRef.current;
    if (!container || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    gsap.registerPlugin(ScrollTrigger);

    const ctx = gsap.context(() => {
      const chapterHeaders = gsap.utils.toArray<HTMLElement>("[data-gallery-chapter]");
      const cards = gsap.utils.toArray<HTMLElement>("[data-gallery-card]");

      if (hasInteractedFilterRef.current) {
        if (chapterHeaders.length > 0) {
          gsap.fromTo(
            chapterHeaders,
            { y: 18, autoAlpha: 0 },
            { y: 0, autoAlpha: 1, duration: 0.55, stagger: 0.05, ease: "power3.out" },
          );
        }
        if (cards.length > 0) {
          gsap.fromTo(
            cards,
            { y: 24, scale: 0.96, autoAlpha: 0 },
            {
              y: 0,
              scale: 1,
              autoAlpha: 1,
              duration: 0.65,
              stagger: { amount: Math.min(0.4, cards.length * 0.035), from: "start" },
              ease: "power3.out",
              clearProps: "transform",
            },
          );
        }
      } else {
        chapterHeaders.forEach((header) => {
          gsap.fromTo(
            header,
            { y: 22, autoAlpha: 0 },
            {
              y: 0,
              autoAlpha: 1,
              duration: 0.75,
              ease: "power3.out",
              scrollTrigger: { trigger: header, start: "top 90%", once: true },
            },
          );
        });

        cards.forEach((card, index) => {
          gsap.fromTo(
            card,
            { y: 34, scale: 0.96, autoAlpha: 0 },
            {
              y: 0,
              scale: 1,
              autoAlpha: 1,
              duration: 0.8,
              delay: (index % 3) * 0.06,
              ease: "power3.out",
              clearProps: "transform",
              scrollTrigger: { trigger: card, start: "top 91%", once: true },
            },
          );
        });
      }
    }, container);

    ScrollTrigger.refresh();
    return () => ctx.revert();
  }, [category, layoutMode, visibleSignature]);

  return (
    <div ref={pageRef} className="readable-content min-h-screen bg-background">
      <Navbar onBook={() => setBooking(true)} />

      <main>
        {/* =================================================================
            SECTION 1: LUSION-INSPIRED SCROLL-MORPH REEL + FLOWING RIBBON
            Desktop: Smooth pinned 210vh stage morphing the full showcase card
            in 3D perspective into the editorial split while the ribbon draws.
           ================================================================= */}
        <section
          id="top"
          ref={morphSectionRef}
          className="lusion-morph-section relative bg-[var(--color-surface-cool)] lg:h-[215vh]"
        >
          <div className="lusion-morph-sticky relative flex min-h-screen flex-col justify-between overflow-hidden px-4 pb-6 pt-24 sm:px-6 lg:sticky lg:top-0 lg:h-screen lg:px-10 lg:pb-8 lg:pt-24">
            {/* Flowing Sculptural Dual-Ribbon SVG (frames card & margins without crossing copy) */}
            <div
              data-lusion-ribbon-wrap
              className="pointer-events-none absolute inset-0 z-10 overflow-hidden"
              aria-hidden="true"
            >
              <svg
                viewBox="0 0 1440 900"
                fill="none"
                preserveAspectRatio="xMidYMid slice"
                className="size-full"
              >
                <defs>
                  <linearGradient id="pns-ribbon-navy" x1="0%" y1="0%" x2="100%" y2="100%">
                    <stop offset="0%" stopColor="#0d2b60" />
                    <stop offset="52%" stopColor="#051838" />
                    <stop offset="100%" stopColor="#173e7d" />
                  </linearGradient>
                  <linearGradient id="pns-ribbon-gold" x1="0%" y1="100%" x2="100%" y2="0%">
                    <stop offset="0%" stopColor="#cf8c55" />
                    <stop offset="50%" stopColor="#f0cfa0" />
                    <stop offset="100%" stopColor="#cf8c55" />
                  </linearGradient>
                </defs>

                {/* Primary sweeping architectural ribbon */}
                <path
                  data-lusion-ribbon-path
                  d="M -90 290 C 80 260, 215 380, 175 565 C 130 770, 390 885, 680 845 C 960 808, 1345 895, 1412 520 C 1455 280, 1355 110, 1515 -45"
                  stroke="url(#pns-ribbon-navy)"
                  strokeWidth="30"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  opacity="0.9"
                />

                {/* Luminous champagne-gold contour ribbon */}
                <path
                  data-lusion-ribbon-path
                  d="M -90 290 C 80 260, 215 380, 175 565 C 130 770, 390 885, 680 845 C 960 808, 1345 895, 1412 520 C 1455 280, 1355 110, 1515 -45"
                  stroke="url(#pns-ribbon-gold)"
                  strokeWidth="4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  opacity="0.95"
                />
              </svg>
            </div>

            {/* Architectural Crosshair Registration Marks (Top) */}
            <div className="relative z-20 mx-auto w-full max-w-[1440px]">
              <CrosshairRow />
            </div>

            {/* Interactive Morph Stage Container */}
            <div className="lusion-stage-perspective relative z-20 mx-auto my-auto flex w-full max-w-[1440px] flex-1 flex-col justify-center gap-10 py-4 lg:block">
              {/* EDITORIAL LAYER (Strictly hidden on lg until media plane shrinks clear) */}
              <div
                data-lusion-editorial-stage
                className="order-2 flex flex-col justify-between gap-6 lg:pointer-events-none lg:absolute lg:inset-0 lg:z-30 lg:order-none lg:py-3"
              >
                {/* Crisp Two-Line Monumental Headline (Sized to fit cleanly above morphed card on all laptops) */}
                <h1 className="max-w-3xl font-display text-[clamp(2.4rem,min(5.6vw,8.6vh),5.4rem)] tracking-[-0.025em] text-ink">
                  <span className="block overflow-hidden">
                    <span
                      data-lusion-headline-line
                      className="block leading-[0.9] lg:whitespace-nowrap"
                    >
                      Timeless Spaces,{" "}
                    </span>
                  </span>
                  <span className="block overflow-hidden">
                    <span
                      data-lusion-headline-line
                      className="block leading-[0.94] lg:whitespace-nowrap"
                    >
                      Brought to <span className="italic text-gold">Light.</span>
                    </span>
                  </span>
                </h1>

                {/* Right-Column Editorial Copy + Lusion Magnetic Dot-Pill CTA */}
                <div className="lg:pointer-events-auto lg:ml-auto lg:mt-auto lg:w-[46%] lg:pb-8 lg:pr-6">
                  <p
                    data-lusion-editorial-copy
                    className="max-w-lg text-base leading-relaxed text-ink/82 sm:text-lg"
                  >
                    We curate sunlit suites, pure vegetarian culinary craft at Vrindavan, rooftop
                    evenings at Cloud 9, and grand banquet celebrations — every frame shaped around
                    warmth, proportion, and quiet luxury in Vellore.
                  </p>

                  <div
                    data-lusion-editorial-copy
                    className="mt-6 flex flex-wrap items-center gap-3.5"
                  >
                    <button
                      type="button"
                      onClick={() => smoothScrollTo("#collection", -72)}
                      className="lusion-dot-pill"
                    >
                      <span className="lusion-dot-pill-dot" aria-hidden="true">
                        <ArrowRight className="lusion-dot-pill-arrow size-3.5" />
                      </span>
                      <span className="lusion-dot-pill-label">Explore Collection</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setBooking(true)}
                      className="lusion-dot-pill lusion-dot-pill-navy"
                    >
                      <span className="lusion-dot-pill-dot" aria-hidden="true">
                        <ArrowUpRight className="lusion-dot-pill-arrow size-3.5" />
                      </span>
                      <span className="lusion-dot-pill-label">Book Your Stay</span>
                    </button>
                  </div>

                  <div
                    data-lusion-editorial-copy
                    className="mt-6 flex items-center gap-6 border-t border-ink/15 pt-4"
                  >
                    <div>
                      <span className="font-display text-2xl leading-none text-ink">
                        {formatCount(allImages.length)}
                      </span>
                      <span className="eyebrow ml-2 text-[0.6rem] text-ink/60">Curated Views</span>
                    </div>
                    <span className="h-4 w-px bg-gold/50" aria-hidden="true" />
                    <div>
                      <span className="font-display text-2xl leading-none text-ink">
                        {formatCount(categories.length - 1)}
                      </span>
                      <span className="eyebrow ml-2 text-[0.6rem] text-ink/60">Spaces</span>
                    </div>
                  </div>
                </div>
              </div>

              {/* MORPHING SHOWCASE MEDIA PLANE (Starts full-bleed center -> 3D curved tilt -> settles bottom-left) */}
              <div
                data-lusion-media-plane
                onMouseEnter={() => setReelPaused(true)}
                onMouseLeave={() => setReelPaused(false)}
                className="lusion-media-plane order-1 relative z-20 mx-auto aspect-[16/10] w-full overflow-hidden rounded-[1.5rem] border border-gold/40 bg-[#051838] shadow-[0_32px_80px_-28px_rgba(5,24,56,0.52)] lg:absolute lg:inset-0 lg:order-none lg:aspect-auto lg:size-full"
              >
                <div data-lusion-media-inner className="relative size-full">
                  {reelSlides.map((slide, index) => {
                    const isCurrent = index === safeReelIndex;
                    return (
                      <img
                        key={slide.id}
                        src={slide.src}
                        alt={slide.alt}
                        loading={index === 0 ? "eager" : "lazy"}
                        fetchPriority={index === 0 ? "high" : "auto"}
                        decoding="async"
                        width={1600}
                        height={1000}
                        aria-hidden={!isCurrent}
                        onError={() => handleImageError(slide)}
                        className={`gallery-hero-slide absolute inset-0 size-full object-cover ${
                          isCurrent ? "is-active" : ""
                        }`}
                      />
                    );
                  })}
                  <div
                    className="pointer-events-none absolute inset-0 bg-[linear-gradient(180deg,rgba(5,24,56,0.28)_0%,rgba(5,24,56,0.18)_45%,rgba(5,24,56,0.68)_100%)]"
                    aria-hidden="true"
                  />
                </div>

                {/* Centered Lusion-Style Split Title ("VIEW [▶] REEL") */}
                <button
                  type="button"
                  onClick={() => {
                    if (activeReelSlide) {
                      setCategory("All");
                      openLightbox(activeReelSlide.id);
                    }
                  }}
                  aria-label="Open featured gallery lightbox"
                  className="group absolute inset-0 z-10 flex items-center justify-center gap-4 px-6 sm:gap-8"
                >
                  <span
                    data-lusion-word-left
                    className="font-display text-[clamp(2.4rem,6.5vw,6.2rem)] leading-none tracking-[0.04em] text-[var(--color-ivory)] drop-shadow-[0_10px_28px_rgba(5,24,56,0.5)]"
                  >
                    VIEW
                  </span>
                  <span
                    data-lusion-play-pill
                    className="lusion-play-pill inline-flex h-12 w-20 items-center justify-center rounded-full bg-[var(--color-ivory)] text-[#051838] shadow-[0_16px_40px_-10px_rgba(5,24,56,0.65)] transition-transform duration-300 group-hover:scale-110 sm:h-16 sm:w-28"
                  >
                    <Play className="ml-0.5 size-5 fill-current sm:size-6" aria-hidden="true" />
                  </span>
                  <span
                    data-lusion-word-right
                    className="font-display text-[clamp(2.4rem,6.5vw,6.2rem)] leading-none tracking-[0.04em] text-[var(--color-ivory)] drop-shadow-[0_10px_28px_rgba(5,24,56,0.5)]"
                  >
                    REEL
                  </span>
                </button>

                {/* Top-Left & Bottom-Right Showcase Meta (dissolves cleanly on scroll) */}
                <div
                  data-lusion-reel-meta
                  className="pointer-events-none absolute inset-x-6 bottom-5 z-10 flex items-end justify-between gap-4 sm:inset-x-8 sm:bottom-7"
                >
                  <div>
                    <p className="eyebrow text-[0.62rem] text-gold">
                      {activeReelSlide?.category ?? "Gallery"} · Hotel PNS Nakshatra
                    </p>
                    <p className="mt-1 font-display text-xl leading-none text-[var(--color-ivory)] sm:text-2xl">
                      {activeReelSlide?.title ?? "Architectural study"}
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="eyebrow hidden text-[0.62rem] text-[var(--color-ivory)]/80 sm:inline">
                      Scroll to morph
                    </span>
                    <span className="eyebrow text-[0.65rem] text-gold">
                      {formatIndex(safeReelIndex)} / {formatCount(reelSlides.length)}
                    </span>
                  </div>
                </div>

                {/* Settled Editorial Corner Caption (visible once morphed to bottom-left) */}
                <div
                  data-lusion-settled-badge
                  className="pointer-events-none absolute inset-x-5 bottom-5 z-10 hidden items-center justify-between lg:flex"
                >
                  <span className="rounded-full border border-gold/50 bg-[#051838]/85 px-3.5 py-1.5 text-[0.7rem] font-semibold uppercase tracking-[0.14em] text-[var(--color-ivory)]">
                    {activeReelSlide?.title ?? "PNS Nakshatra"}
                  </span>
                  <span className="flex size-10 items-center justify-center rounded-full bg-gold text-[#051838]">
                    <Maximize2 className="size-4" />
                  </span>
                </div>

                {/* Animated Reel Progress Bar */}
                {reelSlides.length > 1 ? (
                  <div className="gallery-hero-progress" aria-hidden="true">
                    <span
                      key={safeReelIndex}
                      className={`gallery-hero-progress-fill ${reelPaused ? "is-paused" : ""}`}
                    />
                  </div>
                ) : null}
              </div>
            </div>

            {/* Architectural Crosshair Registration Marks (Bottom) */}
            <div className="relative z-20 mx-auto w-full max-w-[1440px]">
              <CrosshairRow />
            </div>
          </div>
        </section>

        {/* =================================================================
            SECTION 2: STICKY CURATED FILTER BAR + KINETIC EXHIBITION GRID
           ================================================================= */}
        <section
          id="collection"
          className="relative overflow-x-clip bg-[var(--color-surface-cool)] pb-20 pt-6 lg:pb-24 lg:pt-10"
        >
          {/* Subtle Sweeping Champagne-Gold Ribbon Weaving Behind the Gallery Cards */}
          <div
            className="pointer-events-none absolute inset-0 z-0 overflow-hidden"
            aria-hidden="true"
          >
            <svg
              viewBox="0 0 1440 1200"
              fill="none"
              preserveAspectRatio="xMidYMin slice"
              className="size-full"
            >
              <defs>
                <linearGradient id="pns-col-ribbon-gold" x1="0%" y1="0%" x2="100%" y2="100%">
                  <stop offset="0%" stopColor="#d99a5e" />
                  <stop offset="50%" stopColor="#f3d8ad" />
                  <stop offset="100%" stopColor="#cf8c55" />
                </linearGradient>
              </defs>
              <path
                data-collection-ribbon-path
                d="M -120 190 C 180 70, 480 280, 740 240 C 1020 195, 1180 40, 1520 155"
                stroke="url(#pns-col-ribbon-gold)"
                strokeWidth="34"
                strokeLinecap="round"
                opacity="0.45"
              />
              <path
                data-collection-ribbon-path
                d="M 1540 620 C 1220 510, 960 760, 680 710 C 410 660, 190 880, -110 780"
                stroke="url(#pns-col-ribbon-gold)"
                strokeWidth="38"
                strokeLinecap="round"
                opacity="0.45"
              />
            </svg>
          </div>

          <div className="gallery-filter-bar sticky top-[4.5rem] z-30 border-y border-ink/12 px-6 py-4 lg:top-[5.25rem] lg:px-12">
            <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-4 pr-14 sm:pr-16">
              <div
                className="flex flex-wrap items-center gap-2"
                role="tablist"
                aria-label="Gallery categories"
              >
                {categories.map((item, tabIndex) => {
                  const isActive = category === item;
                  const count = categoryCounts[item];
                  return (
                    <button
                      key={item}
                      id={`gallery-tab-${item}`}
                      type="button"
                      role="tab"
                      aria-selected={isActive}
                      aria-controls="gallery-tabpanel"
                      tabIndex={isActive ? 0 : -1}
                      onKeyDown={(event) => {
                        let nextIndex: number | null = null;
                        if (event.key === "ArrowRight") {
                          nextIndex = (tabIndex + 1) % categories.length;
                        } else if (event.key === "ArrowLeft") {
                          nextIndex = (tabIndex - 1 + categories.length) % categories.length;
                        } else if (event.key === "Home") {
                          nextIndex = 0;
                        } else if (event.key === "End") {
                          nextIndex = categories.length - 1;
                        }
                        if (nextIndex === null) return;
                        event.preventDefault();
                        const nextCategory = categories[nextIndex]!;
                        hasInteractedFilterRef.current = true;
                        setCategory(nextCategory);
                        setActiveId(null);
                        document.getElementById(`gallery-tab-${nextCategory}`)?.focus();
                      }}
                      onClick={() => {
                        hasInteractedFilterRef.current = true;
                        setCategory(item);
                        setActiveId(null);
                      }}
                      className={`gallery-filter-pill ${isActive ? "is-active" : ""}`}
                    >
                      <span>{item}</span>
                      <span className="gallery-filter-count">{count}</span>
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center gap-4">
                <p className="eyebrow hidden text-ink/65 sm:block">
                  {visibleImages.length} {visibleImages.length === 1 ? "view" : "views"}
                </p>

                <div
                  className="inline-flex items-center rounded-full border border-ink/15 bg-white/75 p-1"
                  role="group"
                  aria-label="Gallery layout"
                >
                  <button
                    type="button"
                    onClick={() => {
                      hasInteractedFilterRef.current = true;
                      setLayoutMode("editorial");
                    }}
                    aria-pressed={layoutMode === "editorial"}
                    title="Editorial mosaic layout"
                    className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[0.65rem] font-semibold uppercase tracking-[0.12em] transition-colors ${
                      layoutMode === "editorial"
                        ? "bg-[#051838] text-[var(--color-ivory)]"
                        : "text-ink/70 hover:text-ink"
                    }`}
                  >
                    <LayoutGrid className="size-3.5" aria-hidden="true" />
                    <span className="hidden md:inline">Editorial</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      hasInteractedFilterRef.current = true;
                      setLayoutMode("grid");
                    }}
                    aria-pressed={layoutMode === "grid"}
                    title="Uniform grid layout"
                    className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[0.65rem] font-semibold uppercase tracking-[0.12em] transition-colors ${
                      layoutMode === "grid"
                        ? "bg-[#051838] text-[var(--color-ivory)]"
                        : "text-ink/70 hover:text-ink"
                    }`}
                  >
                    <Grid3X3 className="size-3.5" aria-hidden="true" />
                    <span className="hidden md:inline">Grid</span>
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Exhibition Chapters with Scroll-Velocity Kinetic Skew */}
          <div
            ref={collectionRef}
            id="gallery-tabpanel"
            role="tabpanel"
            aria-labelledby={`gallery-tab-${category}`}
            className="relative z-10 mx-auto mt-14 max-w-[1440px] px-6 lg:mt-16 lg:px-12"
          >
            {chapters.length === 0 ? (
              <div className="mx-auto max-w-xl rounded-[1.5rem] border border-dashed border-gold/50 bg-white/60 px-8 py-16 text-center">
                <Sparkles className="mx-auto size-7 text-gold" aria-hidden="true" />
                <h2 className="mt-4 font-display text-3xl text-ink">
                  No views in {category} right now
                </h2>
                <p className="mt-3 text-sm leading-relaxed text-ink/70">
                  Fresh imagery for this collection will appear here automatically once selected.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    hasInteractedFilterRef.current = true;
                    setCategory("All");
                  }}
                  className="lusion-dot-pill lusion-dot-pill-navy mt-7"
                >
                  <span className="lusion-dot-pill-dot" aria-hidden="true">
                    <ArrowRight className="lusion-dot-pill-arrow size-3.5" />
                  </span>
                  <span className="lusion-dot-pill-label">View All Spaces</span>
                </button>
              </div>
            ) : (
              <div ref={kineticGridRef} className="space-y-20 lg:space-y-28">
                {chapters.map((chapter, chapterIndex) => (
                  <section key={chapter.id} aria-labelledby={`${chapter.id}-heading`}>
                    <header
                      data-gallery-chapter
                      className="mb-8 flex flex-col justify-between gap-4 border-b border-ink/15 pb-6 sm:flex-row sm:items-end lg:mb-10"
                    >
                      <div>
                        <p className="eyebrow text-gold">
                          {formatIndex(chapterIndex)} — {chapter.eyebrow}
                        </p>
                        <h2
                          id={`${chapter.id}-heading`}
                          className="mt-2 font-display text-4xl leading-[0.9] text-ink sm:text-5xl lg:text-6xl"
                        >
                          {chapter.title}
                        </h2>
                      </div>
                      <div className="flex flex-col items-start gap-1.5 sm:items-end">
                        <p className="max-w-sm text-sm leading-relaxed text-ink/70 sm:text-right">
                          {chapter.description}
                        </p>
                        <span className="eyebrow text-[0.62rem] text-ink/55">
                          {chapter.images.length}{" "}
                          {chapter.images.length === 1 ? "photograph" : "photographs"}
                        </span>
                      </div>
                    </header>

                    <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-12 lg:gap-6">
                      {chapter.images.map((image, imageIndex) => (
                        <GalleryCard
                          key={image.id}
                          image={image}
                          index={imageIndex}
                          total={chapter.images.length}
                          layoutMode={layoutMode}
                          priority={chapterIndex === 0 && imageIndex < 2}
                          onSelect={openLightbox}
                          onImageError={handleImageError}
                        />
                      ))}
                    </div>
                  </section>
                ))}
              </div>
            )}
          </div>
        </section>

        {/* =================================================================
            SECTION 3: LUSION-STYLE SWEEPING LOOPING RIBBON + IMMERSIVE BAND
            Mirrors the exact 00:07–00:15 sweeping circular ribbon arch,
            monumental 3-line display statement, and framed showcase split.
           ================================================================= */}
        <section
          data-lusion-lower-ribbon-section
          className="lusion-lower-ribbon-section relative isolate overflow-hidden bg-[var(--color-surface-cool)] px-6 pb-24 pt-8 lg:px-12 lg:pb-36 lg:pt-14"
        >
          {/* Monumental Scroll-Scrubbed Looping Sculptural Ribbon SVG */}
          <div
            data-lusion-lower-ribbon-svg
            className="pointer-events-none absolute inset-0 -z-10 overflow-hidden"
            aria-hidden="true"
          >
            <svg
              viewBox="0 0 1440 1320"
              fill="none"
              preserveAspectRatio="xMidYMin slice"
              className="size-full"
            >
              <defs>
                <linearGradient id="pns-lower-ribbon-shadow" x1="0%" y1="0%" x2="100%" y2="100%">
                  <stop offset="0%" stopColor="#051838" stopOpacity="0.16" />
                  <stop offset="50%" stopColor="#051838" stopOpacity="0.08" />
                  <stop offset="100%" stopColor="#051838" stopOpacity="0.16" />
                </linearGradient>
                <linearGradient id="pns-lower-ribbon-gold" x1="100%" y1="0%" x2="0%" y2="100%">
                  <stop offset="0%" stopColor="#d79659" />
                  <stop offset="32%" stopColor="#f2d5a7" />
                  <stop offset="68%" stopColor="#cf8c55" />
                  <stop offset="100%" stopColor="#ecc892" />
                </linearGradient>
                <linearGradient id="pns-lower-ribbon-sheen" x1="0%" y1="0%" x2="100%" y2="100%">
                  <stop offset="0%" stopColor="#fff7e8" stopOpacity="0.85" />
                  <stop offset="50%" stopColor="#f6e2b4" stopOpacity="0.45" />
                  <stop offset="100%" stopColor="#fff7e8" stopOpacity="0.85" />
                </linearGradient>
              </defs>

              {/* Soft depth shadow ribbon offset slightly below */}
              <path
                data-lusion-lower-ribbon-path
                d="M 1540 148 C 1220 112, 920 34, 650 86 C 365 140, 225 385, 345 615 C 460 835, 815 845, 920 635 C 1015 445, 865 265, 675 340 C 460 425, 520 775, 835 900 C 1105 1008, 1345 870, 1525 995"
                stroke="url(#pns-lower-ribbon-shadow)"
                strokeWidth="56"
                strokeLinecap="round"
                strokeLinejoin="round"
                transform="translate(0 12)"
              />

              {/* Primary bold luminous champagne-gold looping ribbon */}
              <path
                data-lusion-lower-ribbon-path
                d="M 1540 148 C 1220 112, 920 34, 650 86 C 365 140, 225 385, 345 615 C 460 835, 815 845, 920 635 C 1015 445, 865 265, 675 340 C 460 425, 520 775, 835 900 C 1105 1008, 1345 870, 1525 995"
                stroke="url(#pns-lower-ribbon-gold)"
                strokeWidth="48"
                strokeLinecap="round"
                strokeLinejoin="round"
              />

              {/* Crisp luminous champagne inner highlight spine */}
              <path
                data-lusion-lower-ribbon-path
                d="M 1540 148 C 1220 112, 920 34, 650 86 C 365 140, 225 385, 345 615 C 460 835, 815 845, 920 635 C 1015 445, 865 265, 675 340 C 460 425, 520 775, 835 900 C 1105 1008, 1345 870, 1525 995"
                stroke="url(#pns-lower-ribbon-sheen)"
                strokeWidth="5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </div>

          <div className="mx-auto max-w-[1440px]">
            {/* Centered Floating Pill CTA Nestled Inside the Ribbon Arch (Lusion 00:07) */}
            <div className="flex justify-center py-6 lg:py-10">
              <button
                type="button"
                onClick={() => {
                  hasInteractedFilterRef.current = true;
                  setCategory("All");
                  smoothScrollTo("#collection", -72);
                }}
                className="lusion-dot-pill"
              >
                <span className="lusion-dot-pill-dot" aria-hidden="true">
                  <ArrowRight className="lusion-dot-pill-arrow size-3.5" />
                </span>
                <span className="lusion-dot-pill-label">See All Spaces</span>
              </button>
            </div>

            {/* Monumental 3-Line Editorial Statement Over the Looping Ribbon (Lusion 00:08–00:09) */}
            <h2
              data-lusion-lower-heading
              className="mx-auto mt-10 max-w-5xl py-8 text-left font-display text-[clamp(2.8rem,7.2vw,6.8rem)] tracking-[-0.025em] text-ink lg:mt-16 lg:py-16"
            >
              <span className="block overflow-hidden">
                <span data-lusion-lower-line className="block leading-[0.9]">
                  Where Every Space{" "}
                </span>
              </span>
              <span className="block overflow-hidden">
                <span data-lusion-lower-line className="block leading-[0.92]">
                  Becomes an <span className="italic text-[#051838]">Immersive</span>{" "}
                </span>
              </span>
              <span className="block overflow-hidden">
                <span data-lusion-lower-line className="block leading-[0.94]">
                  Experience.
                </span>
              </span>
            </h2>

            {/* Asymmetric Sculpted Showcase Frame + Craft Story Split (Lusion 00:10) */}
            <div
              data-lusion-lower-story
              className="mt-10 grid items-center gap-10 lg:mt-16 lg:grid-cols-[1.12fr_0.88fr] lg:gap-16"
            >
              <button
                type="button"
                data-lusion-lower-frame
                onClick={() => {
                  const target = allImages[1] ?? allImages[0];
                  if (target) {
                    setCategory("All");
                    openLightbox(target.id);
                  }
                }}
                aria-label="Inspect featured architectural space"
                className="lusion-showcase-device group relative block w-full overflow-hidden rounded-[2rem] border-[10px] border-[#051838] bg-[#051838] text-left shadow-[0_36px_80px_-28px_rgba(5,24,56,0.58)] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-gold sm:border-[14px]"
              >
                <div className="relative aspect-[16/10] w-full overflow-hidden rounded-[1.15rem]">
                  <img
                    src={(allImages[1] ?? allImages[0] ?? galleryImages[0])?.src}
                    alt={
                      (allImages[1] ?? allImages[0] ?? galleryImages[0])?.alt ??
                      "Hotel PNS Nakshatra architectural view"
                    }
                    loading="lazy"
                    decoding="async"
                    width={1400}
                    height={900}
                    onError={() => {
                      const target = allImages[1] ?? allImages[0];
                      if (target) handleImageError(target);
                    }}
                    className="size-full object-cover transition-transform duration-[900ms] ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:scale-[1.05]"
                  />
                  <div
                    className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#051838]/75 via-transparent to-transparent"
                    aria-hidden="true"
                  />
                  <div className="pointer-events-none absolute inset-x-5 bottom-5 flex items-end justify-between gap-4">
                    <div>
                      <p className="eyebrow text-[0.62rem] text-gold">Curated Highlight</p>
                      <p className="mt-1 font-display text-2xl leading-none text-[var(--color-ivory)] sm:text-3xl">
                        {(allImages[1] ?? allImages[0] ?? galleryImages[0])?.title ??
                          "Hotel PNS Nakshatra"}
                      </p>
                    </div>
                    <span className="flex size-10 items-center justify-center rounded-full bg-gold text-[#051838] transition-transform duration-300 group-hover:scale-110">
                      <Maximize2 className="size-4" />
                    </span>
                  </div>
                </div>
              </button>

              <div className="space-y-6 lg:pl-4">
                <p
                  data-lusion-lower-copy
                  className="text-base leading-relaxed text-ink/85 sm:text-lg"
                >
                  We do not design rooms merely for a night&apos;s rest. Every corner of Hotel PNS
                  Nakshatra is composed around warm light, quiet acoustic balance, and timeless
                  Vellore hospitality that guests remember long after departure.
                </p>
                <p
                  data-lusion-lower-copy
                  className="text-base leading-relaxed text-ink/75 sm:text-lg"
                >
                  From intimate family dining at Vrindavan and open-sky evenings at Cloud 9 to
                  pillarless celebrations in our banquet halls, each space feels considered,
                  polished, and unmistakably yours.
                </p>
                <div data-lusion-lower-copy className="flex flex-wrap items-center gap-4 pt-2">
                  <button
                    type="button"
                    onClick={() => setBooking(true)}
                    className="lusion-dot-pill lusion-dot-pill-navy"
                  >
                    <span className="lusion-dot-pill-dot" aria-hidden="true">
                      <ArrowRight className="lusion-dot-pill-arrow size-3.5" />
                    </span>
                    <span className="lusion-dot-pill-label">Reserve Your Stay</span>
                  </button>
                  <Link href="/rooms" className="lusion-dot-pill">
                    <span className="lusion-dot-pill-dot" aria-hidden="true">
                      <ArrowUpRight className="lusion-dot-pill-arrow size-3.5" />
                    </span>
                    <span className="lusion-dot-pill-label">Explore Rooms</span>
                  </Link>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Closing Architectural Invitation Band */}
        <section className="dark-surface relative isolate overflow-hidden bg-[#051838] px-6 py-24 text-center lg:px-12 lg:py-32">
          <div
            className="pointer-events-none absolute inset-0 -z-10 bg-[radial-gradient(circle_at_50%_50%,rgba(207,140,85,0.18),transparent_52%)]"
            aria-hidden="true"
          />
          <div className="mx-auto max-w-3xl" data-gallery-cta>
            <p className="eyebrow text-gold">Hotel PNS Nakshatra · Vellore</p>
            <h2 className="mt-5 font-display text-[clamp(2.8rem,7vw,6.2rem)] leading-[0.86] text-[var(--color-ivory)]">
              Experience these spaces <span className="italic text-gold">in person.</span>
            </h2>
            <p className="mx-auto mt-6 max-w-xl text-base leading-relaxed text-[var(--color-ivory)]/75">
              From sunlit suites and rooftop evenings at Cloud 9 to grand celebrations in our
              banquet halls, reserve your stay with us.
            </p>
            <div className="mt-9 flex flex-wrap items-center justify-center gap-4">
              <button type="button" onClick={() => setBooking(true)} className="lusion-dot-pill">
                <span className="lusion-dot-pill-dot" aria-hidden="true">
                  <ArrowRight className="lusion-dot-pill-arrow size-3.5" />
                </span>
                <span className="lusion-dot-pill-label">Book Your Stay</span>
              </button>
              <Link
                href="/rooms"
                className="luxury-button-ghost editorial-panel-button inline-flex items-center gap-2 rounded-full px-7 py-3.5"
              >
                Explore rooms <ArrowUpRight className="size-4" aria-hidden="true" />
              </Link>
            </div>
          </div>
        </section>
      </main>

      <Footer onBook={() => setBooking(true)} />
      <BookingPanel
        open={booking}
        details={defaultBookingDetails}
        onClose={() => setBooking(false)}
      />

      {activeImage ? (
        <GalleryLightbox
          images={visibleImages}
          activeIndex={activeIndex}
          direction={lightboxDirection}
          onClose={closeLightbox}
          onNavigate={navigateLightbox}
          onSelectIndex={selectLightboxIndex}
          onImageError={handleImageError}
        />
      ) : null}
    </div>
  );
}
