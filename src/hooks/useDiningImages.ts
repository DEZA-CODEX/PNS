import { useEffect, useMemo, useState } from "react";
import {
  diningImageRepository,
  getSelectedDiningImages,
  refreshHomepageImages,
  refreshSectionImages,
} from "@/services/roomImageRepository";
import type {
  DiningImage,
  DiningImageDestination,
  DiningImageLoadResult,
  DiningType,
} from "@/types/roomImages";

const EMPTY_RESULT: DiningImageLoadResult = {
  images: [],
  warnings: [],
  displayCounts: {
    vrindavan: { diningPage: 1, diningHero: 1 },
    cloud9: { diningPage: 1, diningHero: 1 },
    clinq: { diningPage: 1, diningHero: 1 },
  },
};

export function useDiningImageLibrary(apiEndpoint = "/images/dining") {
  const [result, setResult] = useState<DiningImageLoadResult>(EMPTY_RESULT);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let mounted = true;
    let lastSignature = "";
    const load = () => {
      void diningImageRepository
        .listImages(apiEndpoint)
        .then((loaded) => {
          if (!mounted) return;
          const signature = JSON.stringify([loaded.images, loaded.warnings, loaded.displayCounts]);
          if (signature !== lastSignature) {
            lastSignature = signature;
            setResult(loaded);
          }
          setError((current) => (current === null ? current : null));
        })
        .catch((reason: unknown) => {
          if (mounted) {
            setError(
              reason instanceof Error ? reason.message : "Dining images could not be loaded.",
            );
          }
        });
    };
    load();
    const intervalId = window.setInterval(() => {
      if (document.visibilityState === "visible") load();
    }, 60_000);
    const unsubscribe = diningImageRepository.subscribe(load);
    const onManagedImagesChanged = (event: Event) => {
      const collection = (event as CustomEvent<{ collection?: string }>).detail?.collection;
      if (!collection || collection === "dining") {
        void (
          apiEndpoint === "/images/homepage"
            ? refreshHomepageImages()
            : refreshSectionImages("dining")
        )
          .catch(() => undefined)
          .then(() => load());
      }
    };
    const onFocus = () => {
      void (
        apiEndpoint === "/images/homepage"
          ? refreshHomepageImages()
          : refreshSectionImages("dining")
      )
        .catch(() => undefined)
        .then(() => load());
    };
    window.addEventListener("pns-managed-images-changed", onManagedImagesChanged);
    window.addEventListener("focus", onFocus);
    return () => {
      mounted = false;
      window.clearInterval(intervalId);
      window.removeEventListener("focus", onFocus);
      unsubscribe();
      window.removeEventListener("pns-managed-images-changed", onManagedImagesChanged);
    };
  }, [apiEndpoint]);

  return { ...result, error };
}

export function useDiningImages(destination: DiningImageDestination, diningType?: DiningType) {
  const { images, warnings, displayCounts, error } = useDiningImageLibrary();
  const selected = useMemo(
    () => getSelectedDiningImages(images, destination, diningType),
    [images, destination, diningType],
  );
  return {
    images: selected,
    allImages: images as DiningImage[],
    warnings,
    displayCounts,
    error,
  };
}
