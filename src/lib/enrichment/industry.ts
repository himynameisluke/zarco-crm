// A short industry name for a SIC code, in the words people type into the CRM,
// so that companies filled in here can be filtered together with the rest. The
// longest matching start of the code wins. Null means the code says nothing
// useful: a holding company, a dormant one, "other business support".
const INDUSTRIES: Record<string, string | null> = {
  "01": "Farming", "02": "Forestry", "03": "Fishing", "05": "Mining", "06": "Energy", "07": "Mining", "08": "Mining",
  "09": "Mining", "10": "Food and drink", "11": "Food and drink", "12": "Manufacturing", "13": "Manufacturing",
  "14": "Manufacturing", "15": "Manufacturing", "16": "Manufacturing", "17": "Manufacturing", "18": "Printing",
  "19": "Energy", "2": "Manufacturing", "21": "Pharmaceuticals", "31": "Manufacturing", "32": "Manufacturing",
  "33": "Engineering", "35": "Utilities", "36": "Utilities", "37": "Utilities", "38": "Waste and recycling",
  "39": "Waste and recycling", "41": "Construction", "42": "Construction", "43": "Construction", "45": "Motor trade",
  "46": "Wholesale", "47": "Retail", "49": "Logistics", "491": "Transport", "493": "Transport", "50": "Logistics",
  "501": "Transport", "503": "Transport", "51": "Transport", "512": "Logistics", "52": "Logistics", "53": "Logistics",
  "55": "Hospitality", "56": "Hospitality", "58": "Publishing", "582": "Software", "59": "Media", "60": "Media",
  "61": "Telecoms", "62": "IT services", "6201": "Software", "63": "IT services", "639": "Media",
  "64": "Financial services", "6419": "Banking", "642": null, "65": "Insurance", "653": "Financial services",
  "66": "Financial services", "662": "Insurance", "68": "Property", "691": "Legal", "692": "Accountancy", "701": null,
  "702": "Consultancy", "7021": "Marketing", "71": "Engineering", "7111": "Architecture", "72": "Research",
  "73": "Marketing", "74": "Professional services", "741": "Design", "742": "Photography", "7499": null, "75": "Veterinary",
  "77": "Hire and leasing", "78": "Recruitment", "79": "Travel", "80": "Security", "81": "Facilities management",
  "82": "Business services", "823": "Events", "8299": null, "84": "Public sector", "85": "Education", "86": "Healthcare",
  "87": "Social care", "88": "Social care", "90": "Arts and leisure", "91": "Arts and leisure", "92": "Gambling",
  "93": "Sport and leisure", "94": "Charities and membership bodies", "95": "Repairs", "96": "Personal services",
};

/** The first code that says anything about what the company does. */
export function industryFromSic(codes: readonly string[]): string | null {
  for (const code of codes) {
    for (let length = code.length; length > 0; length--) {
      const industry = INDUSTRIES[code.slice(0, length)];
      if (industry === null) break;
      if (industry) return industry;
    }
  }
  return null;
}
