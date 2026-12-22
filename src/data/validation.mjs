import { color } from "d3-color";

export const editableLinkFields = new Set(["label", "colour", "hidden", "identity"]);

export function validateRecordFields(record, fail) {
  for (const field of ["name", "label", "subtitle"]) {
    if (record[field] != null && typeof record[field] !== "string") fail(`${field} must be text or null`);
  }
  if (record.colour != null && (typeof record.colour !== "string" || !color(record.colour))) fail("colour must be a CSS colour or null");
  if (record.hidden !== undefined && typeof record.hidden !== "boolean") fail("hidden must be boolean");
  if (record.identity !== undefined && (!Number.isFinite(record.identity) || record.identity < 0 || record.identity > 1)) {
    fail("identity must be a number from 0 to 1");
  }
}

export function validateMarkerFields(feature, fail) {
  if (feature.markerHeight !== undefined && (!Number.isFinite(feature.markerHeight) || feature.markerHeight <= 0)) fail("markerHeight must be positive and finite");
  if (feature.markerSide !== undefined && !["above", "below"].includes(feature.markerSide)) fail("markerSide must be above or below");
  if (feature.markerLabelAnchor !== undefined && !["start", "middle", "end"].includes(feature.markerLabelAnchor)) fail("markerLabelAnchor must be start, middle or end");
  if (feature.markerLabelAngle !== undefined && !Number.isFinite(feature.markerLabelAngle)) fail("markerLabelAngle must be finite");
}
