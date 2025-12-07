
import { db } from "./db";
import { chargesReportData, apiKeys } from "@shared/schema";

export async function seedDummyData() {
    console.log("Seeding dummy charge data...");

    const dummyCharges = [
        {
            patientName: "John Smith",
            dosDate: "2023-10-15",
            dob: "1980-05-20",
            insuranceCompanyName: "Blue Cross Blue Shield",
            policyNumber: "BCBS123456",
            cptCode: "99213",
            chargeAmount: "150.00",
            denial: "Yes",
            denialAmount: "150.00",
            denialDate: "2023-11-01",
            reasonCode1: "CO-16",
            reasonCodeDescription: "Claim lacks information",
            chargeNote: "Patient ID missing from valid field",
            chargeNoteDate: new Date(),
        },
        {
            patientName: "Jane Doe",
            dosDate: "2023-10-18",
            dob: "1992-11-10",
            insuranceCompanyName: "Aetna",
            policyNumber: "AE9876543",
            cptCode: "99214",
            chargeAmount: "225.00",
            denial: "No",
            denialAmount: "0.00",
            reasonCode1: "",
            chargeNote: "Paid in full",
            chargeNoteDate: new Date(),
        },
        {
            patientName: "Michael Johnson",
            dosDate: "2023-11-05",
            dob: "1975-03-15",
            insuranceCompanyName: "Medicare",
            policyNumber: "MC11223344",
            cptCode: "73721",
            chargeAmount: "1200.00",
            denial: "Yes",
            denialAmount: "1200.00",
            denialDate: "2023-11-20",
            reasonCode1: "CO-50",
            reasonCodeDescription: "Medical necessity not met",
            chargeNote: "Requires peer-to-peer review",
            chargeNoteDate: new Date(),
        },
        {
            patientName: "Sarah Connor",
            dosDate: "2023-11-12",
            dob: "1984-08-25",
            insuranceCompanyName: "UnitedHealthcare",
            policyNumber: "UHC556677",
            cptCode: "99203",
            chargeAmount: "180.00",
            denial: "Yes",
            denialAmount: "180.00",
            denialDate: "2023-11-25",
            reasonCode1: "CO-22",
            reasonCodeDescription: "Coordination of benefits",
            chargeNote: "Checking secondary insurance",
            chargeNoteDate: new Date(),
        },
        {
            patientName: "Robert Paulson",
            dosDate: "2023-12-01",
            dob: "1970-01-01",
            insuranceCompanyName: "Cigna",
            policyNumber: "CI998877",
            cptCode: "99213",
            chargeAmount: "150.00",
            denial: "Yes",
            denialAmount: "150.00",
            denialDate: "2023-12-10",
            reasonCode1: "CO-197",
            reasonCodeDescription: "Precertification absent",
            chargeNote: "Retro-auth requested",
            chargeNoteDate: new Date(),
        }
    ];

    try {
        await db.insert(chargesReportData).values(dummyCharges).onConflictDoNothing();
        console.log(`Seeded ${dummyCharges.length} dummy charges.`);
    } catch (e) {
        console.error("Error seeding dummy data:", e);
    }
}
