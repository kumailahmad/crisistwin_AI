/** Published by PDMA Balochistan at https://www.pdma.gob.pk/contact-us (read 2026-12-23, not tested by calling). */
export const PDMA = {
  controlRoom: "081-9241133",
  office: "081-9241118",
  fax: "081-9241126",
  email: "dgpdmagob@gmail.com",
  website: "https://www.pdma.gob.pk/contact-us",
} as const;

/** International form, so the call also works from another city or a foreign SIM. */
export const pdmaTel = (n: string) => `tel:+92${n.replace(/\D/g, "").replace(/^0/, "")}`;
