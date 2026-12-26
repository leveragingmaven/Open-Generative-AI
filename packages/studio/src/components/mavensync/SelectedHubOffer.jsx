import React, { useEffect, useState } from "react";
import { getCurrentCreatorOsKnowledgePack } from "../../lib/intelligence/creatorOsKnowledgePackService.js";

// Show only the selection that was actually synchronized to Creator OS.
export function SelectedHubOffer() {
  const [title, setTitle] = useState("");
  useEffect(() => {
    let current = true;
    getCurrentCreatorOsKnowledgePack().then(pack => {
      const offers = pack?.offers;
      const selected = offers?.active?.find(item => item.id && item.id === offers.selectedOfferId);
      if (current && typeof selected?.title === "string") setTitle(selected.title);
    }).catch(() => {});
    return () => { current = false; };
  }, []);
  return title ? <p className="break-words py-2 text-sm text-slate-200">Selected Hub offer · <strong>{title}</strong></p> : null;
}
