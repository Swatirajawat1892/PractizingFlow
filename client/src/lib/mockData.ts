export interface ChargeData {
  Id: number;
  ChargePostDate: string;
  DosDate: string;
  CptCode: string;
  Description: string;
  ChargeAmount: number;
  Payment: number;
  Adjustment: number;
  DueAmount: number;
  Denial: string; // "Yes" or "No"
  DenialAmount: number;
  InsuranceCompanyName: string;
  ReasonCode1: string;
  ReasonCodeDescription: string;
  RemarkCodes: string;
  ClaimStatus: string;
  PatientName: string;
}

const INSURANCE_COMPANIES = [
  "Blue Cross Blue Shield",
  "Aetna",
  "UnitedHealthcare",
  "Cigna",
  "Medicare",
  "Humana"
];

const DENIAL_REASONS = [
  { code: "CO-16", desc: "Claim/service lacks information or has submission/billing error(s)" },
  { code: "CO-18", desc: "Duplicate claim/service" },
  { code: "CO-22", desc: "This care may be covered by another payer per coordination of benefits" },
  { code: "CO-27", desc: "Expenses incurred after coverage terminated" },
  { code: "CO-29", desc: "The time limit for filing has expired" },
  { code: "CO-45", desc: "Charge exceeds fee schedule/maximum allowable or contracted/legislated fee arrangement" },
  { code: "CO-50", desc: "These are non-covered services because this is not deemed a 'medical necessity' by the payer" },
  { code: "CO-97", desc: "The benefit for this service is included in the payment/allowance for another service/procedure that has already been adjudicated" }
];

const CPT_CODES = [
  { code: "99213", desc: "Office/outpatient visit for the evaluation and management of an established patient" },
  { code: "99214", desc: "Office/outpatient visit for the evaluation and management of an established patient (moderate)" },
  { code: "99203", desc: "Office/outpatient visit for the evaluation and management of a new patient" },
  { code: "36415", desc: "Collection of venous blood by venipuncture" },
  { code: "80053", desc: "Comprehensive metabolic panel" },
  { code: "85025", desc: "Blood count; complete (CBC), automated (Hgb, Hct, RBC, WBC and platelet count) and automated differential WBC count" }
];

function randomDate(start: Date, end: Date) {
  return new Date(start.getTime() + Math.random() * (end.getTime() - start.getTime())).toISOString().split('T')[0];
}

export function generateMockData(count: number = 50): ChargeData[] {
  return Array.from({ length: count }).map((_, i) => {
    const isDenial = Math.random() > 0.6; // 40% chance of denial for demo purposes
    const chargeAmount = Math.floor(Math.random() * 500) + 50;
    const insurance = INSURANCE_COMPANIES[Math.floor(Math.random() * INSURANCE_COMPANIES.length)];
    const cpt = CPT_CODES[Math.floor(Math.random() * CPT_CODES.length)];
    const denialReason = isDenial ? DENIAL_REASONS[Math.floor(Math.random() * DENIAL_REASONS.length)] : null;

    return {
      Id: i + 1,
      ChargePostDate: randomDate(new Date(2024, 0, 1), new Date(2024, 11, 31)),
      DosDate: randomDate(new Date(2024, 0, 1), new Date(2024, 11, 31)),
      CptCode: cpt.code,
      Description: cpt.desc,
      ChargeAmount: chargeAmount,
      Payment: isDenial ? 0 : chargeAmount * 0.8,
      Adjustment: isDenial ? 0 : chargeAmount * 0.2,
      DueAmount: isDenial ? chargeAmount : 0,
      Denial: isDenial ? "Yes" : "No",
      DenialAmount: isDenial ? chargeAmount : 0,
      InsuranceCompanyName: insurance,
      ReasonCode1: denialReason?.code || "",
      ReasonCodeDescription: denialReason?.desc || "",
      RemarkCodes: isDenial ? `N${Math.floor(Math.random() * 500)}` : "",
      ClaimStatus: isDenial ? "Denied" : "Paid",
      PatientName: `Patient ${i + 1}`
    };
  });
}
