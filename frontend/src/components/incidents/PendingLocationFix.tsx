"use client";

import { useT } from "@/lib/i18n/LanguageContext";
import { MapPinOff } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui";
import { incidents } from "@/lib/services";
import { LocationPicker, type Picked } from "./LocationPicker";

/** Lets the reporter add coordinates to a report that was sent with "location pending". */
export function PendingLocationFix({
  incidentId,
  onSaved,
  onError,
}: {
  incidentId: number;
  onSaved: (message: string) => void;
  onError: (message: string) => void;
}) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const [pick, setPick] = useState<Picked | null>(null);
  const [busy, setBusy] = useState(false);

  async function save() {
    if (!pick) return;
    setBusy(true);
    try {
      const r = await incidents.updateLocation(incidentId, pick.lat, pick.lon, pick.source === "gps" ? "gps" : "map_pin");
      onSaved(r.message);
    } catch (e) {
      onError(e instanceof Error ? e.message : "Could not save the location.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3.5">
      <p className="flex items-center gap-1.5 text-sm font-semibold text-ct-text">
        <MapPinOff className="h-4 w-4 text-amber-600 dark:text-amber-400" aria-hidden /> {t("Location pending")}
      </p>
      <p className="mt-1 text-xs text-ct-muted">
        {t("Responders cannot see where this is yet. Share your GPS or drop a pin on the map.")}
      </p>
      {!open ? (
        <Button className="mt-3" variant="outline" onClick={() => setOpen(true)}>
          {t("Add location")}
        </Button>
      ) : (
        <div className="mt-3 space-y-3">
          <LocationPicker value={pick} onChange={setPick} />
          <div className="flex gap-2">
            <Button loading={busy} disabled={!pick} onClick={save}>
              {t("Save location")}
            </Button>
            <Button variant="ghost" onClick={() => setOpen(false)}>
              {t("Cancel")}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
