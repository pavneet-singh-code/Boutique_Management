"use client";

import { useSyncExternalStore } from "react";
import { getMe, subscribeMe } from "./api";

/**
 * Who may see what in the app. The server checks the same rules on every
 * request; this only decides which buttons and screens to show.
 */
const FEATURES = {
  money: ["owner", "uploader"], // amounts on orders and bills (to bill and record payments)
  earnings: ["owner"], // totals of money received, value of orders, monthly / yearly reviews
  orders: ["owner", "uploader", "manager", "social_media"],
  editOrders: ["owner", "uploader", "manager"], // details, parts and measurements
  assign: ["owner", "manager"], // plan each suit's steps and give them out
  deleteOrders: ["owner"],
  upload: ["owner", "uploader"],
  customers: ["owner", "uploader"],
  mergeCustomers: ["owner"],
  bills: ["owner", "uploader"],
  makeBills: ["owner"],
  recordPayments: ["owner", "uploader"],
  reports: ["owner", "uploader"],
  export: ["owner", "uploader"],
  dataCheck: ["owner", "uploader"],
  team: ["owner"],
  backup: ["owner"],
  boutiqueSettings: ["owner"],
  allActivity: ["owner"],
  myWork: ["worker", "social_media", "owner", "uploader", "manager"],
  confirmDelivery: ["owner", "uploader", "manager"],
  contentView: ["owner", "uploader", "social_media"],
  contentEdit: ["owner", "social_media"],
  okToPost: ["owner", "uploader"],
};

export const ROLES = ["owner", "uploader", "manager", "worker", "social_media"];

export function can(role, feature) {
  return Boolean(role && FEATURES[feature]?.includes(role));
}

/** First screen after logging in. */
export function homeFor(role) {
  if (role === "worker") return "/my-work";
  if (role === "social_media") return "/content";
  if (role === "manager") return "/pending";
  return "/dashboard";
}

/** The logged-in employee (null while unknown / logged out). */
export function useMe() {
  return useSyncExternalStore(subscribeMe, getMe, () => null);
}

/** Shortcut: can the logged-in person use this feature? */
export function useCan(feature) {
  const me = useMe();
  return can(me?.role, feature);
}
