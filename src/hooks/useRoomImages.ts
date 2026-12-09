import { useEffect, useMemo, useState } from "react";
import {
  getSelectedRoomImages,
  refreshHomepageImages,
  refreshSectionImages,
  roomImageRepository,
} from "@/services/roomImageRepository";
import type { RoomImage, RoomImageDestination, RoomType } from "@/types/roomImages";

export function useRoomImageLibrary(apiEndpoint = "/images/rooms") {
  const [images, setImages] = useState<RoomImage[]>([]);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let mounted = true;
    let lastSignature = "";
    const load = () => {
      void roomImageRepository
        .listImages(apiEndpoint)
        .then((result) => {
          if (!mounted) return;
          const loadFailed =
            result.images.length === 0 &&
            result.warnings.some((warning) => warning.includes("could not be loaded"));
          if (loadFailed) {
            setWarnings(result.warnings);
            setError(result.warnings[0] ?? "Room images could not be loaded.");
            return;
          }
          const signature = JSON.stringify([result.images, result.warnings]);
          if (signature !== lastSignature) {
            lastSignature = signature;
            setImages(result.images);
            setWarnings(result.warnings);
          }
          setError((current) => (current === null ? current : null));
        })
        .catch((reason: unknown) => {
          if (!mounted) return;
          setError(reason instanceof Error ? reason.message : "Room images could not be loaded.");
        });
    };

    const refreshAndLoad = () => {
      void (
        apiEndpoint === "/images/homepage" ? refreshHomepageImages() : refreshSectionImages("room")
      ).then(
        () => load(),
        () => undefined,
      );
    };

    load();
    const intervalId = window.setInterval(() => {
      if (document.visibilityState === "visible") refreshAndLoad();
    }, 60_000);
    const unsubscribe = roomImageRepository.subscribe(load);
    const onManagedImagesChanged = (event: Event) => {
      const collection = (event as CustomEvent<{ collection?: string }>).detail?.collection;
      if (!collection || collection === "room") {
        refreshAndLoad();
      }
    };
    const onFocus = () => refreshAndLoad();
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

  return { images, warnings, error };
}

export function useRoomImages(destination: RoomImageDestination, roomType?: RoomType) {
  const endpoint = destination === "homepage" ? "/images/homepage" : "/images/rooms";
  const { images, warnings, error } = useRoomImageLibrary(endpoint);
  const selected = useMemo(
    () => getSelectedRoomImages(images, destination, roomType),
    [images, destination, roomType],
  );

  return { images: selected, allImages: images, warnings, error };
}
