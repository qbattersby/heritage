// Modified 2026-12-29. AGPL-3.0-only.
import type { EventType, Sex } from '../generated/prisma/enums';

// A cross-reference identifies one record in one file, never a database ID.
export const XREF = /^@[a-zA-Z0-9_][a-zA-Z0-9_.:-]*@$/;

export const PERSON_EVENT_TAG: Partial<Record<EventType, string>> = {
  BIRTH: 'BIRT',
  BAPTISM: 'BAPM',
  DEATH: 'DEAT',
  BURIAL: 'BURI',
  CREMATION: 'CREM',
  OCCUPATION: 'OCCU',
  RESIDENCE: 'RESI',
  EDUCATION: 'EDUC',
  EMIGRATION: 'EMIG',
  IMMIGRATION: 'IMMI',
  NATURALIZATION: 'NATU',
};

export const UNION_EVENT_TAG: Partial<Record<EventType, string>> = {
  MARRIAGE: 'MARR',
  MARRIAGE_BANNS: 'MARB',
  ENGAGEMENT: 'ENGA',
  DIVORCE: 'DIV',
  ANNULMENT: 'ANUL',
};

export const SEX_TO_GEDCOM: Record<Sex, string> = {
  MALE: 'M',
  FEMALE: 'F',
  NON_BINARY: 'X',
  UNKNOWN: 'U',
};
