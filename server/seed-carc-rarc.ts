import { db } from "./db";
import { carc, rarc, carcRarcLink, carcRarcAction } from "@shared/schema";

const commonCarcCodes = [
  { carcCode: "CO-4", description: "The procedure code is inconsistent with the modifier used or a required modifier is missing.", isActive: true },
  { carcCode: "CO-5", description: "The procedure code/bill type is inconsistent with the place of service.", isActive: true },
  { carcCode: "CO-15", description: "The authorization number is missing, invalid, or does not apply to the billed services or provider.", isActive: true },
  { carcCode: "CO-16", description: "Claim/service lacks information or has submission/billing error(s) which is needed for adjudication.", isActive: true },
  { carcCode: "CO-18", description: "Exact duplicate claim/service.", isActive: true },
  { carcCode: "CO-22", description: "This care may be covered by another payer per coordination of benefits.", isActive: true },
  { carcCode: "CO-23", description: "The impact of prior payer(s) adjudication including payments and/or adjustments.", isActive: true },
  { carcCode: "CO-26", description: "Expenses incurred prior to coverage.", isActive: true },
  { carcCode: "CO-27", description: "Expenses incurred after coverage terminated.", isActive: true },
  { carcCode: "CO-29", description: "The time limit for filing has expired.", isActive: true },
  { carcCode: "CO-45", description: "Charge exceeds fee schedule/maximum allowable or contracted/legislated fee arrangement.", isActive: true },
  { carcCode: "CO-50", description: "These are non-covered services because this is not deemed a medical necessity by the payer.", isActive: true },
  { carcCode: "CO-96", description: "Non-covered charge(s). At least one Remark Code must be provided.", isActive: true },
  { carcCode: "CO-97", description: "The benefit for this service is included in the payment/allowance for another service/procedure that has already been adjudicated.", isActive: true },
  { carcCode: "CO-167", description: "This (these) diagnosis(es) is (are) not covered.", isActive: true },
  { carcCode: "CO-197", description: "Precertification/authorization/notification absent.", isActive: true },
  { carcCode: "CO-198", description: "Precertification/authorization exceeded.", isActive: true },
  { carcCode: "CO-252", description: "An attachment/other documentation is required to adjudicate this claim/service.", isActive: true },
  { carcCode: "PR-1", description: "Deductible Amount.", isActive: true },
  { carcCode: "PR-2", description: "Coinsurance Amount.", isActive: true },
  { carcCode: "PR-3", description: "Co-payment Amount.", isActive: true },
  { carcCode: "PR-96", description: "Patient responsibility - non-covered charges.", isActive: true },
  { carcCode: "OA-23", description: "The impact of prior payer(s) adjudication including payments and/or adjustments.", isActive: true },
];

const commonRarcCodes = [
  { rarcCode: "M51", description: "Missing/incomplete/invalid procedure code(s).", isActive: true },
  { rarcCode: "M79", description: "Missing/incomplete/invalid charge amount.", isActive: true },
  { rarcCode: "MA04", description: "Secondary payment cannot be considered without the identity of or payment information from the primary payer.", isActive: true },
  { rarcCode: "MA130", description: "Your claim contains incomplete and/or invalid information.", isActive: true },
  { rarcCode: "N115", description: "Payment adjusted because this service was not prescribed by a physician, not prescribed prior to delivery, the prescription is incomplete, or the prescription is not current.", isActive: true },
  { rarcCode: "N386", description: "Missing/incomplete/invalid referring provider primary identifier.", isActive: true },
  { rarcCode: "N429", description: "Patient has other coverage that may be primary.", isActive: true },
  { rarcCode: "N479", description: "Missing/incomplete/invalid date of birth.", isActive: true },
  { rarcCode: "N519", description: "Invalid combination of service and place of service.", isActive: true },
  { rarcCode: "N522", description: "The time limit for filing has expired. Filing deadline missed.", isActive: true },
  { rarcCode: "N539", description: "Claim received with missing or incomplete prior authorization.", isActive: true },
  { rarcCode: "N620", description: "Missing/incomplete/invalid date of service.", isActive: true },
  { rarcCode: "N657", description: "This claim should have been submitted to patient's other health plan.", isActive: true },
];

const commonCarcRarcLinks = [
  { carcCode: "CO-16", rarcCode: "MA130" },
  { carcCode: "CO-16", rarcCode: "M51" },
  { carcCode: "CO-29", rarcCode: "N522" },
  { carcCode: "CO-50", rarcCode: "N479" },
  { carcCode: "CO-197", rarcCode: "N539" },
  { carcCode: "CO-22", rarcCode: "N429" },
  { carcCode: "CO-22", rarcCode: "N657" },
];

const commonActions = [
  { 
    carcCode: "CO-16", 
    rarcCode: "MA130", 
    actionOrder: 1, 
    actionText: "Review claim for missing or incomplete information. Check patient demographics, dates of service, and diagnosis codes.",
    isActive: true
  },
  { 
    carcCode: "CO-16", 
    rarcCode: "MA130", 
    actionOrder: 2, 
    actionText: "Correct the identified errors and resubmit the claim with complete information.",
    isActive: true
  },
  { 
    carcCode: "CO-29", 
    rarcCode: "N522", 
    actionOrder: 1, 
    actionText: "Check if timely filing limit has passed. Most payers allow 90-365 days from date of service.",
    isActive: true
  },
  { 
    carcCode: "CO-29", 
    rarcCode: "N522", 
    actionOrder: 2, 
    actionText: "If applicable, file an appeal with proof of timely original submission or claim for exception due to payer delays.",
    isActive: true
  },
  { 
    carcCode: "CO-50", 
    rarcCode: "N479", 
    actionOrder: 1, 
    actionText: "Review medical necessity documentation. Gather additional clinical notes supporting the service.",
    isActive: true
  },
  { 
    carcCode: "CO-50", 
    rarcCode: "N479", 
    actionOrder: 2, 
    actionText: "Submit peer-to-peer review request or formal appeal with supporting documentation.",
    isActive: true
  },
  { 
    carcCode: "CO-197", 
    rarcCode: "N539", 
    actionOrder: 1, 
    actionText: "Obtain prior authorization retroactively if allowed by the payer. Check policy for retro-auth window.",
    isActive: true
  },
  { 
    carcCode: "CO-197", 
    rarcCode: "N539", 
    actionOrder: 2, 
    actionText: "If retro-auth is denied, file an appeal explaining clinical urgency or administrative error.",
    isActive: true
  },
  { 
    carcCode: "CO-22", 
    rarcCode: "N429", 
    actionOrder: 1, 
    actionText: "Verify patient's other insurance coverage and update coordination of benefits.",
    isActive: true
  },
  { 
    carcCode: "CO-22", 
    rarcCode: "N429", 
    actionOrder: 2, 
    actionText: "Resubmit to correct primary payer or submit secondary claim with primary EOB.",
    isActive: true
  },
];

async function seedCarcRarc() {
  console.log("Starting CARC/RARC seed...");

  try {
    console.log("Inserting CARC codes...");
    for (const c of commonCarcCodes) {
      try {
        await db.insert(carc).values(c).onConflictDoNothing();
      } catch (e) {
        console.log(`  Skipping duplicate CARC: ${c.carcCode}`);
      }
    }
    console.log(`  Inserted ${commonCarcCodes.length} CARC codes`);

    console.log("Inserting RARC codes...");
    for (const r of commonRarcCodes) {
      try {
        await db.insert(rarc).values(r).onConflictDoNothing();
      } catch (e) {
        console.log(`  Skipping duplicate RARC: ${r.rarcCode}`);
      }
    }
    console.log(`  Inserted ${commonRarcCodes.length} RARC codes`);

    console.log("Inserting CARC-RARC links...");
    for (const link of commonCarcRarcLinks) {
      try {
        await db.insert(carcRarcLink).values(link).onConflictDoNothing();
      } catch (e) {
        console.log(`  Skipping duplicate link: ${link.carcCode}-${link.rarcCode}`);
      }
    }
    console.log(`  Inserted ${commonCarcRarcLinks.length} links`);

    console.log("Inserting suggested actions...");
    for (const action of commonActions) {
      try {
        await db.insert(carcRarcAction).values(action).onConflictDoNothing();
      } catch (e) {
        console.log(`  Skipping duplicate action`);
      }
    }
    console.log(`  Inserted ${commonActions.length} actions`);

    console.log("CARC/RARC seed completed successfully!");
  } catch (error) {
    console.error("Error seeding CARC/RARC data:", error);
    throw error;
  }
}

seedCarcRarc().then(() => process.exit(0)).catch(() => process.exit(1));
