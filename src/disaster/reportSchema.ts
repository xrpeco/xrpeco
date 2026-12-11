import * as v from 'valibot';
import { PREFECTURES } from '../lib/prefectures.ts';
import type {
  DisasterReport,
  Eew,
  P2pReport,
  Quake,
  Section,
  Tsunami,
  WarningReport,
} from './disaster.ts';

// The shapes of /api/disaster's answer: the server caches upstream sections with them, the pages parse the reply.
const nullableNumber = v.nullable(v.number());
const nullableString = v.nullable(v.string());
const strings = v.array(v.string());

export const sectionSchema = <T>(data: v.GenericSchema<T>): v.GenericSchema<Section<T>> =>
  v.nullable(v.object({ data, fetchedAt: v.number() }));

export const warningReportSchema: v.GenericSchema<WarningReport> = v.object({
  headlines: strings,
  reportedAt: nullableString,
  warnings: v.array(
    v.object({ areas: strings, fresh: v.boolean(), level: v.number(), name: v.string() }),
  ),
});

const quake: v.GenericSchema<Quake> = v.object({
  depth: nullableNumber,
  hypocenter: nullableString,
  lat: nullableNumber,
  lng: nullableNumber,
  magnitude: nullableNumber,
  maxScale: v.number(),
  prefectures: strings,
  time: v.string(),
  tsunami: v.string(),
});

const tsunami: v.GenericSchema<Tsunami> = v.object({
  areas: v.array(
    v.object({
      firstHeight: nullableString,
      grade: v.string(),
      immediate: v.boolean(),
      maxHeight: nullableString,
      name: v.string(),
    }),
  ),
  cancelled: v.boolean(),
  time: v.string(),
});

const eew: v.GenericSchema<Eew> = v.object({
  cancelled: v.boolean(),
  hypocenter: nullableString,
  magnitude: nullableNumber,
  prefectures: strings,
  time: v.string(),
});

export const p2pReportSchema: v.GenericSchema<P2pReport> = v.object({
  eews: v.array(eew),
  quakes: v.array(quake),
  tsunamis: v.array(tsunami),
});

/** The quake part of a report, as `/api/disaster?only=quakes` answers. */
export const p2pSectionSchema = sectionSchema(p2pReportSchema);

export const disasterReportSchema: v.GenericSchema<DisasterReport> = v.object({
  campaigns: v.array(v.object({ id: v.string(), title: v.string() })),
  jma: sectionSchema(warningReportSchema),
  office: v.string(),
  p2p: p2pSectionSchema,
  prefecture: v.picklist(PREFECTURES),
});
