import { NextRequest, NextResponse } from 'next/server';
import { GoogleGenerativeAI } from '@google/generative-ai';

// Known Indian DISCOM names for fuzzy matching
const KNOWN_DISCOMS = [
  'BSES Yamuna',
  'BSES Rajdhani',
  'TATA Power Delhi',
  'MSEDCL',
  'UPPCL',
  'JVVNL',
  'PSPCL',
  'CESC Kolkata',
  'BESCOM Bangalore',
  'TNEB Chennai',
  'DHBVN', 'UHBVN',        // Haryana
  'APEPDCL', 'APCPDCL',    // Andhra Pradesh
  'WBSEDCL',                // West Bengal
  'MGVCL', 'PGVCL', 'DGVCL', 'UGVCL', // Gujarat (Torrent Power)
  'Torrent Power',
  'Adani Electricity Mumbai',
  'BRPL', 'BYPL',           // BSES divisions
  'SBPDCL', 'NBPDCL',       // Bihar
  'CSPDCL',                  // Chhattisgarh
  'TSGENCO', 'TSSPDCL', 'TSNPDCL', // Telangana
  'KSEB',                    // Kerala
  'HESCOM', 'GESCOM', 'MESCOM', 'CESC Mysuru', // Karnataka
];

// Fuzzy match to find the closest known DISCOM
function matchDiscom(raw: string | null): string | null {
  if (!raw) return null;
  const lower = raw.toLowerCase().trim();

  // Direct match
  const exact = KNOWN_DISCOMS.find(d => d.toLowerCase() === lower);
  if (exact) return exact;

  // Partial match
  const partial = KNOWN_DISCOMS.find(
    d => lower.includes(d.toLowerCase()) || d.toLowerCase().includes(lower)
  );
  if (partial) return partial;

  // Keyword-based matching for common patterns
  if (lower.includes('bses') && lower.includes('yamuna')) return 'BSES Yamuna';
  if (lower.includes('bses') && lower.includes('rajdhani')) return 'BSES Rajdhani';
  if (lower.includes('brpl')) return 'BSES Rajdhani';
  if (lower.includes('bypl')) return 'BSES Yamuna';
  if (lower.includes('tata') && lower.includes('power')) return 'TATA Power Delhi';
  if (lower.includes('tpddl')) return 'TATA Power Delhi';
  if (lower.includes('msedcl') || lower.includes('mahadiscom')) return 'MSEDCL';
  if (lower.includes('uppcl') || (lower.includes('uttar pradesh') && lower.includes('power'))) return 'UPPCL';
  if (lower.includes('jvvnl') || lower.includes('jaipur vidyut')) return 'JVVNL';
  if (lower.includes('pspcl') || lower.includes('punjab')) return 'PSPCL';
  if (lower.includes('cesc') && lower.includes('kolkata')) return 'CESC Kolkata';
  if (lower.includes('bescom') || (lower.includes('bangalore') && lower.includes('electricity'))) return 'BESCOM Bangalore';
  if (lower.includes('tangedco') || lower.includes('tneb') || lower.includes('tamil')) return 'TNEB Chennai';
  if (lower.includes('adani')) return 'Adani Electricity Mumbai';
  if (lower.includes('torrent')) return 'Torrent Power';
  if (lower.includes('dhbvn') || lower.includes('dakshin haryana')) return 'DHBVN';
  if (lower.includes('uhbvn') || lower.includes('uttar haryana')) return 'UHBVN';
  if (lower.includes('kseb') || lower.includes('kerala')) return 'KSEB';

  // Return raw value if no match (user can manually adjust)
  return raw.trim();
}

export async function POST(req: NextRequest) {
  try {
    const formData = await req.formData();
    const file = formData.get('file') as File | null;

    if (!file) {
      return NextResponse.json({ error: 'No file provided' }, { status: 400 });
    }

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      return NextResponse.json({ error: 'GEMINI_API_KEY is not configured in .env.local' }, { status: 500 });
    }

    // Convert file to base64
    const buffer = Buffer.from(await file.arrayBuffer());
    const base64Data = buffer.toString('base64');
    let mimeType = file.type || 'image/jpeg';

    // Ensure proper MIME type for common file extensions
    const fileName = file.name?.toLowerCase() || '';
    if (fileName.endsWith('.pdf')) mimeType = 'application/pdf';
    else if (fileName.endsWith('.png')) mimeType = 'image/png';
    else if (fileName.endsWith('.jpg') || fileName.endsWith('.jpeg')) mimeType = 'image/jpeg';

    const prompt = `You are an expert at reading and analyzing Indian electricity bills from all DISCOM providers across India.

Analyze this electricity bill image/document carefully and extract EXACTLY these two pieces of information:

1. **DISCOM Provider Name**: The electricity distribution company that issued this bill.
   - Look for company names, logos, headers, letterheads, or any text indicating the provider
   - Common names: BSES Yamuna, BSES Rajdhani, TATA Power Delhi (TPDDL), MSEDCL (Maharashtra), UPPCL, JVVNL, PSPCL, CESC Kolkata, BESCOM Bangalore, TNEB/TANGEDCO Chennai, DHBVN, UHBVN, KSEB, Adani Electricity, Torrent Power
   - The name may appear anywhere on the bill — in the header, footer, or watermark

2. **Customer ID / Consumer Number / CA Number**: The unique account identifier for this customer.
   - This could be labeled as: "Customer ID", "Consumer No", "Consumer Number", "CA No", "CA Number", "K Number", "Account No", "Account Number", "Connection No", "Service No", "Contract Account", "Business Partner"
   - It is typically a numeric string (6-15 digits), sometimes with a prefix
   - Look for the MOST PROMINENT customer identifier on the bill

Return ONLY a raw JSON object with exactly these keys:
{
  "discom": "the provider name you found",
  "customerId": "the customer/consumer/CA number you found"
}

If you cannot find one of these, set its value to null.
Do NOT include any markdown formatting, code blocks, or extra text. Just the raw JSON object.`;

    const genAI = new GoogleGenerativeAI(apiKey);
    let textPayload = '';

    // Use gemini-2.0-flash — fast and accurate for vision tasks
    const model = genAI.getGenerativeModel({ model: 'gemini-2.0-flash' });

    try {
      const result = await model.generateContent([
        prompt,
        {
          inlineData: {
            data: base64Data,
            mimeType: mimeType,
          },
        },
      ]);
      textPayload = result.response.text();
    } catch (apiError) {
      console.error('[extractBill] Gemini API error:', apiError);
      return NextResponse.json(
        { error: 'Failed to analyze bill. Please check your GEMINI_API_KEY and try again.' },
        { status: 500 }
      );
    }

    console.log('[extractBill] Raw Gemini output:', textPayload);

    // Parse JSON response
    let extracted;
    try {
      // Clean potential markdown blocks just in case
      const cleaned = textPayload
        .replace(/```json\s*/gi, '')
        .replace(/```\s*/g, '')
        .replace(/^\s*\n/, '')
        .trim();
      extracted = JSON.parse(cleaned);
    } catch (parseError) {
      console.error('[extractBill] Failed to parse Gemini output:', textPayload, parseError);
      
      // Try to extract with regex as fallback
      const discomMatch = textPayload.match(/"discom"\s*:\s*"([^"]*)"/i);
      const idMatch = textPayload.match(/"customerId"\s*:\s*"([^"]*)"/i);
      extracted = {
        discom: discomMatch ? discomMatch[1] : null,
        customerId: idMatch ? idMatch[1] : null,
      };
    }

    // Apply fuzzy DISCOM matching to standardize the name
    extracted.discom = matchDiscom(extracted.discom);

    console.log('[extractBill] Extracted:', extracted);

    return NextResponse.json(extracted);

  } catch (error) {
    console.error('[extractBill] Error:', error);
    return NextResponse.json(
      { error: 'Failed to process the bill. Please try again or enter details manually.' },
      { status: 500 }
    );
  }
}
