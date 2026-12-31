/* Shield Force — heuristic fraud message scanner (fully on-device) */
(function () {
  "use strict";

  const EXEMPLARS = {
    upi: `Good morning sir. I am Major Vikram Rathore from 14 Rajput Rifles, currently posted at forward area so cannot come to meet you. I want to buy your sofa set at full price, no bargaining. I am sending advance through army payment system. Just scan this QR code and enter your UPI PIN to receive Rs 15,000 advance. Please do fast, my duty is starting in 10 minutes. Jai Hind.`,
    invest: `🚀 FAUJI WEALTH CLUB 🚀 Exclusive for defence brothers! Our SEBI-expert mentor is giving GUARANTEED 3% DAILY returns on defence-friendly crypto staking. Turn your DSOP withdrawal of ₹5 lakh into ₹15 lakh in 90 days — 100% guaranteed, zero risk! Yesterday Hav. Suresh withdrew ₹2.4 lakh profit (screenshot attached). Only 7 slots left, join fast: bit.ly/fauji-wealth. Pay joining amount to mentor UPI: wealthguru77@ybl`,
    welfare: `🙏 URGENT APPEAL 🙏 Brave shaheed Capt. Sharma left behind a 3-year-old daughter. Indian Army Welfare Trust is collecting for her education. Even ₹100 counts! Donate NOW on UPI: rahulk1987@ybl. Government will match every donation TODAY ONLY. Forward to 10 groups, don't let a martyr's family down. Do not verify, just donate from your heart. 🇮🇳`,
    pension: `ALERT: Dear pensioner, your SPARSH life certificate has FAILED verification. Your pension will be permanently BLOCKED tonight at 12 AM. To reactivate immediately, click http://sparsh-pension-update.xyz and confirm the OTP you receive on your mobile, or pay Rs 499 reactivation fee on UPI 9876543210@paytm. Do not share this with anyone, this is a confidential defence matter. — PCDA Pension Cell`,
    arrest: `This is Inspector Raghav Kumar, Mumbai Cyber Crime Branch, CBI referral case no. 337/2026. A parcel with your Aadhaar number contains illegal drugs and 4 passports. You are under DIGITAL ARREST from this moment. Stay on this video call, do not disconnect, do not inform anyone including your family. To verify your funds are not black money, immediately transfer your savings to the RBI supervised account IFSC UTIB0000993 A/c 92110034556677. If you disconnect, arrest warrant will be executed tonight.`,
    safe: `Dear Sir/Madam, this is a reminder from your unit's Family Welfare Organisation that the next fraud-awareness briefing is on Saturday at 1100h in the station auditorium. Families are requested to attend. For queries, contact the FWO office through the exchange. No payment or registration is required.`
  };

  /* Shared pieces used by more than one signature.
     \b does not work next to Devanagari letters, so Hindi terms are written without it. */
  const MOBILE = String.raw`(?:\+?91[\s-]?)?[6-9][\dx]{4}[\s-]?[\dx]{5}\b`;
  const DEADLINE = new RegExp(String.raw`\b(with)?in \d+ (min(ute)?s?|hrs?|hours?)\b|\b(today|tonight|aaj|aaj raat)\b|\bat \d{1,2}([:.]\d{2})? ?(am|pm)\b|\d+ ?(घंटे|मिनट)|आज`, "i");
  const THREAT = new RegExp(String.raw`\b(block\w*|suspend\w*|deactivat\w*|freez\w*|frozen|stopped|expir\w*|disconnect\w*|cancell?ed|on hold|cut off|be cut|band ho\w*|band kar\w*)\b|बंद|ब्लॉक|रोक दी|निलंबित`, "i");
  const OTP_WORD = /\b(otp|one[- ]?time password)\b|ओटीपी/i;
  // "Do not share it", "never share your OTP", "SBI never asks for OTP": a warning, not a request
  const OTP_WARNING = /\b(do not|don'?t|never|not to)\s+(share|disclose|tell|give|reveal)\b|\bnever (asks?|call\w*) (you )?for\b|share (the )?otp \d*\s*(only )?with (the )?(delivery|courier)/gi;
  const OTP_REQUEST = /\b(share|tell|send|confirm|enter|provide|give|forward|read|batao|batayein|bataye\w*|bhej\w*|de do)\b.{0,30}\b(otp|code)\b|\b(otp|code)\b.{0,30}\b(share|tell|send|confirm|enter|provide|batao|batayein|bataye\w*|bhej\w*|de do)\b|(otp|ओटीपी).{0,20}(बताएं|बताइए|बताओ|बता दें|भेजें|शेयर)|code you (receive|received|got|get)|(\d+[- ]digit|verification|security) code/i;
  const UPI_HANDLE = /\b([a-z0-9._-]{2,})@(ybl|paytm|okaxis|oksbi|okhdfcbank|okicici|apl|ibl|axl|upi)\b/gi;
  // Big merchants collect through their own handles (swiggy@ybl, zomato@hdfcbank); those are not personal IDs
  const MERCHANTS = /^(swiggy|zomato|amazon|flipkart|myntra|irctc|bigbasket|blinkit|zepto|uber|ola|rapido|jio|airtel|vodafone|vi|bsnl|phonepe|paytm|bescom|tatapower|adani|bses|dmart|reliance|bookmyshow|makemytrip|redbus|dominos|cred|netflix|hotstar|lic)/i;

  const BRANDS = ["sbi", "yono", "hdfc", "icici", "axis", "kotak", "pnb", "bob", "canara", "paytm", "phonepe", "incometax", "itrefund", "sparsh", "pcda", "uidai", "aadhaar", "epfo", "irctc", "npci", "rbi", "jio", "airtel", "amazon", "flipkart", "pmkisan", "indiapost", "army", "csd", "echs"];
  const OFFICIAL = /(^|\.)(sbi|sbi\.co\.in|onlinesbi\.com|onlinesbi\.sbi|hdfcbank\.com|icicibank\.com|axisbank\.com|kotak\.com|pnbindia\.in|bankofbaroda\.in|canarabank\.com|paytm\.com|phonepe\.com|npci\.org\.in|rbi\.org\.in|irctc\.co\.in|jio\.com|airtel\.in|amazon\.in|amazon\.com|flipkart\.com|gov\.in|nic\.in)$/i;
  const CHEAP_TLD = /\.(xyz|top|club|online|site|buzz|icu|link|info|live|vip|shop|cc)$/i;
  const LURE_WORD = /(^|[.-])(verify|verification|update|kyc|refund|secure|login|reward|claim|bonus|helpdesk|support)([.-]|$)/i;

  function badLink(text) {
    const re = /(?:https?:\/\/|www\.)([a-z0-9-]+(?:\.[a-z0-9-]+)+)\S*|\b([a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|in|net|org|co|xyz|top|club|online|site|buzz|icu|link|info|live|vip|shop|cc))\b(?![@\w])/gi;
    for (const m of text.matchAll(re)) {
      const host = (m[1] || m[2]).toLowerCase().replace(/^www\./, "");
      const brand = BRANDS.some((b) => new RegExp(`(^|[.-])${b}`).test(host));
      if (CHEAP_TLD.test(host) || /\.(in|co|gov)\.(net|com)$/.test(host) ||
          (LURE_WORD.test(host) && !OFFICIAL.test(host)) || (brand && !OFFICIAL.test(host))) {
        return { sample: m[0] };
      }
    }
    return null;
  }

  function otpAsk(text) {
    if (!OTP_WORD.test(text) && !/code you (receive|received|got|get)|(\d+[- ]digit|verification|security) code/i.test(text)) return null;
    const warned = OTP_WARNING.test(text);
    const rest = text.replace(OTP_WARNING, " ... ");
    const ask = rest.match(OTP_REQUEST);
    if (ask) return { sample: ask[0] };
    if (warned || !OTP_WORD.test(text)) return null;   // a plain "your OTP is…" notice that warns you is not a request
    return { sample: text.match(OTP_WORD)[0] };
  }

  /* signature bank: [regex or test(text), weight, flagTitle, explanation, weak]
     A test returns null or { sample, w } (w overrides the weight).
     A weak hint ("tonight", "blocked", "fast") is ordinary on its own, so it only counts
     when the message also carries another sign of fraud. */
  const SIGS = [
    [otpAsk, 30, "OTP request or OTP-centric flow", "No bank, army office, SPARSH or telecom company ever asks for an OTP. An OTP mentioned as something to share/confirm is a decisive fraud marker."],
    [(t) => {
      const m = t.match(/\b(upi pin|mpin|atm pin|cvv|password|pin)\b/i);
      if (!m || (m[1].toLowerCase() === "pin" && !/\b(enter|share|tell|send|type)\b.{0,20}\bpin\b/i.test(t))) return null;
      if (/\b(was|is|has been|have been)\s+(successfully\s+)?(changed|reset|updated|set)\b/i.test(t)) return null;   // a change notice, not a request
      return { sample: m[0] };
    }, 30, "Payment credential harvesting", "PINs, CVVs and passwords authorise outgoing transactions. Any message requesting them is fraud, full stop."],
    [/scan.{0,24}(qr|code)|qr.{0,16}(scan|code)/i, 24, "QR-scan payment flow", "Scanning a QR + entering a PIN sends money OUT. Receiving money never requires scanning anything."],
    [/\b(receive|get|collect)\b.{0,32}\b(advance|payment|money|amount|refund)\b/i, 12, "'Receive money' framing", "Framing an outgoing action as 'receiving' payment is the core inversion of UPI reversal fraud.", true],
    [/\b(urgent\w*|immediately|right now|(with)?in \d+ (min(ute)?s?|hrs?|hours?)|fast|jaldi|today only|tonight|last chance|turant|abhi click\w*|fauran)\b|तुरंत|फौरन|जल्दी|अभी क्लिक|\d+ ?घंटे में/i, 14, "Manufactured urgency", "Deadlines in minutes or hours exist to stop you thinking or consulting anyone. Real institutions give written notice and time.", true],
    [THREAT, 12, "Threat of blocking / suspension", "'Account blocked today' is a fear lever. Banks and SPARSH never cut services the same day over a message.", true],
    [/\b(do not (tell|inform|disclose)|don'?t tell|confidential|secret|tell no one|do not verify)\b|kisi ko (mat|na) bata\w*|किसी को (न|मत) बता/i, 18, "Secrecy / isolation demand", "Forbidding you from consulting family, bank or unit is a control tactic used in digital-arrest and pension fraud."],
    [/\b(guarantee[d]?|assured|100%|zero risk|risk[- ]free|double your|no risk)\b/i, 18, "Guaranteed returns / zero risk", "Guaranteed profit claims are the arithmetic signature of Ponzi fraud — regulated products never promise this."],
    [/\b(\d+(\.\d+)?%\s*(daily|per day|weekly)( profit| returns?)?)\b/i, 20, "Impossible return rate", "Daily/weekly percentage returns compound to absurd annual figures — mathematical proof of a scam."],
    [/\b(lottery|jackpot|prize|winner|lucky draw|selected)\b/i, 16, "Unsolicited prize / lottery", "You cannot win a lottery you never entered. Prize bait exists to extract 'processing fees'."],
    [/\b(processing fee|registration fee|activation fee|reactivation fee|clearance|release fee|caution deposit|joining amount|gst refund|advance fee|court fee|bail|pay(ing)? (rs\.? ?[\d,]+ )?advance)\b/i, 22, "Advance-fee demand", "Paying money to receive money (fees, deposits, charges) is the universal extraction pattern. Entitlements and refunds are always free."],
    [badLink, 22, "Suspicious link domain", "Cheap throwaway domains impersonating institutions. Real portals use official government/bank domains — type them yourself."],
    [/\b(bit\.ly|tinyurl|t\.co|goo\.gl|cutt\.ly|rb\.gy)\b/i, 16, "Shortened link", "URL shorteners hide the real destination — a standard phishing wrapper."],
    [/\.apk\b/i, 26, "APK file installation", "Sideloaded APKs can read your SMS and intercept OTPs. Banks and government bodies never distribute apps over chat."],
    [/\b(anydesk|teamviewer|screen ?share|quick ?support|rustdesk)\b/i, 26, "Remote-access app request", "Screen-share tools give callers live control of your phone and visibility of your PINs. Legitimate support never needs them."],
    [/\b(major|colonel|captain|brigadier|jco|havildar|subedar)\b.{0,80}\b(posted|posting|border|forward area|field area|duty)\b/i, 18, "Military identity prop", "Rank-and-posting stories are the classic trust prop of army-impersonation fraud. Real buyers don't flash rank; real officials are verifiable on unit lines."],
    [/\b(cannot (come|meet)|can'?t meet|unable to meet|not able to come)\b/i, 12, "Refuses to meet in person", "Refusal to inspect goods or meet face-to-face sets up the online payment trick.", true],
    [/\b(army welfare|welfare (fund|trust)|shaheed|martyr|veer nari)\b/i, 12, "Welfare / martyr emotional bait", "Charity fraud borrows the credibility of soldier welfare. Genuine funds use institutional accounts, never personal UPI handles.", true],
    [(t) => {
      for (const m of t.matchAll(UPI_HANDLE)) if (!MERCHANTS.test(m[1])) return { sample: m[0] };
      return null;
    }, 14, "Personal UPI handle for institutional payment", "Institutions never collect via name@bank personal UPI IDs. A personal handle collecting 'official' money is a mule account."],
    [/\b(digital arrest|video call.{0,30}(police|cbi|interrogat)|stay on (the )?(call|camera|line))\b/i, 30, "'Digital arrest' script", "Digital arrest does not exist in Indian law. No agency detains or interrogates over video calls, and none takes money for 'verification'."],
    [/\b(cbi|police|customs|narcotics|ed|income tax)\b.{0,60}\b(case|warrant|arrest|parcel|laundering|illegal)\b/i, 18, "Law-enforcement intimidation", "Fear of police action is the opening move of extortion scripts. Real notices arrive in writing and are verifiable at a police station."],
    [/\b(rbi (supervised|approved) account|safe custody|verification (transfer|deposit)|transfer (all|your) (savings|funds|money))\b/i, 28, "'Verification transfer' demand", "No investigation involves moving your money anywhere. This demand IS the theft."],
    [/\b(e-?kyc|kyc|know your customer)\b|केवाईसी/i, 12, "KYC pretext", "'KYC expiry' is the most common phishing pretext in India. KYC is done through your bank's own app/branch, never via links or calls."],
    [/\b(aadhaar|pan card|pan|account number|account details|ifsc)\b.{0,40}\b(send|share|confirm|verify|update)\b|\b(send|share|confirm|verify|update)\b.{0,20}\b(aadhaar|pan|pan card|account number|account details|ifsc)\b/i, 14, "Identity data harvesting", "Collecting ID and account details over chat feeds identity theft and loan fraud."],
    [/\b(sparsh|pension|ppo|life certificate|jeevan pramaan)\b.{0,60}\b(block\w*|stop\w*|fail\w*|expir\w*|verify|update|otp|fee|band)\b|(पेंशन|जीवन प्रमाण).{0,60}(बंद|रोक|ब्लॉक|अपडेट|OTP)/i, 20, "Pension-system impersonation", "SPARSH/PCDA never call or message for OTPs, fees or 'reactivation'. Pension processes are free and run through official portals."],
    [/\b(csd|canteen)\b.{0,50}\b(quota|discount|sale|offer|booking)\b/i, 16, "CSD quota bait", "Canteen entitlements are non-transferable and never sold through messages or social media."],
    [/\b(forward (this|to)|share (in|to) \d+ group)/i, 10, "Viral forwarding pressure", "Messages engineering their own spread recruit YOU as the scammer's distribution network.", true],
    [/\b(screenshot|payment proof)\b/i, 8, "Screenshot as payment proof", "Payment screenshots are trivially faked. Only a credit visible in your own bank app is proof.", true],
    [/\b(only \d+ (slots?|seats?)|limited (slots?|offer|period|stock))\b/i, 10, "Artificial scarcity", "Fake scarcity ('7 slots left') manufactures the same rushed decision as a deadline.", true],
    /* ---- added signatures ---- */
    [(t) => {
      const m = t.match(/\b(electricity|power|light|bijli|connection)\b.{0,80}\b(disconnect\w*|cut|kat\w*|band)\b|बिजली.{0,60}(कट|बंद|काट)/i);
      // a planned maintenance outage is normal; an "officer" on a mobile number or an "unpaid bill" threat is not
      if (!m || !(new RegExp(MOBILE, "i").test(t) || /\b(officer|bill\b.{0,30}\b(not|un)\s?(paid|updated?))\b/i.test(t))) return null;
      return { sample: m[0] };
    }, 24, "Fake electricity disconnection notice", "Power companies send bills with due dates and written notices. They never cut supply tonight or ask you to call an 'officer' on a mobile number."],
    [(t) => {
      const job = t.match(/\b(part[- ]?time|work from home|wfh|online (task|job)|task[- ](job|based)|prepaid tasks?|simple tasks?|daily tasks?|liking (youtube|videos|posts)|like (youtube )?videos|rate hotels?|google (map )?reviews?)\b/i);
      if (!job) return null;
      const pay = /\b(earn|income|salary|commission|kamai|kamao|kamaye)\b.{0,40}(₹|rs\.?|inr|\d)|(₹|rs\.?|inr) ?[\d,]+.{0,20}\b(daily|per day|a day)\b/i.test(t);
      if (!pay) return null;
      return { sample: job[0], w: /\b(telegram|whatsapp)\b/i.test(t) ? 38 : 26 };
    }, 26, "Part-time job / task offer", "Paying you to like videos, rate hotels or do online tasks is how task fraud begins. Later you are asked to deposit money to unlock bigger earnings, and it is never returned."],
    [(t) => {
      const m = t.match(/\b(income ?tax|it|itr|tax)\b.{0,40}\brefund\b|\brefund\b.{0,40}\bincome ?tax\b/i);
      if (!m || !(badLink(t) || /\b(click|verify|update|claim|link)\b/i.test(t))) return null;
      return { sample: m[0] };
    }, 20, "Income tax refund bait", "The Income Tax Department pays refunds straight into your verified bank account. It never sends links or asks for details to release a refund."],
    [(t) => {
      const m = t.match(new RegExp(String.raw`\b(call|contact|whatsapp|message|sms|dial|reach)\b.{0,40}?${MOBILE}|(कॉल|संपर्क).{0,20}?${MOBILE}`, "i"));
      if (!m) return null;
      const org = /\b(customer care|helpline|officer|executive|department|bank|support|manager)\b/i.test(t);
      return { sample: m[0], w: org ? 24 : 14 };
    }, 14, "Asks you to call a private mobile number", "Banks, utilities and government offices publish official helplines. A request to urgently call or WhatsApp a 10-digit mobile number puts you in the hands of whoever answers.", true],
    [/\b(record\w*|video|photos?|pics?|clip)\b.{0,80}\b(upload|leak|viral|send (it )?to (all )?your (contacts|family|friends))\b|\b(upload|leak|viral)\b.{0,40}\b(your )?(video|photos?|pics?)\b/i, 34, "Blackmail / sextortion threat", "Threats to leak a video or photo unless you pay are blackmail. Do not pay; paying only brings more demands. Report it at cybercrime.gov.in or 1930."],
    [/\b(pre-?approved|instant|personal|flexible|easy|quick|urgent)\b.{0,30}\bloans?\b|\bloans?\s+(of\s+)?up\s?to\b.{0,15}(₹|rs\.?|inr|\d)|\bapply\b.{0,20}\b(personal\s+)?loan\b|\bloan\b.{0,20}\b(approved|sanctioned|disburs\w*|limit)\b|लोन|ऋण/i, 22,
      "Unsolicited loan offer", "Loan offers you never asked for, with a link or button to 'check status' or 'apply', are how fake loan apps start. They steal your contacts and photos, charge hidden fees and then harass you. Apply only in your bank's own app or branch."],
    [/\b(click|tap|press)\b.{0,40}\b(button|link|below|here)\b|\bcheck (your )?status\b.{0,20}\b(button|link|below)\b|\b(link|button) below\b|neeche (diye )?(gaye )?link|नीचे.{0,15}(लिंक|बटन)/i, 12,
      "Pushes you to tap a link or button", "Messages that steer you to 'click the button below' want you on a page they control. Open the official app or type the address yourself instead.", true],
    [/\b(dear|hi|hello|respected)\s+(customer|user|account ?holder|client|member|beneficiary|valued customer)\b/i, 8,
      "Generic greeting", "Your bank and the forces' offices know your name. 'Dear Customer' messages are sent in bulk to thousands of numbers.", true],
    [(t) => {
      const m = t.match(/\b(account|profile|details|information|info|kyc|mobile number|phone number|email|address|nominee|bank details)\b.{0,40}\b(has been|have been|was|were|is)\s+(successfully\s+)?(updated|changed|modified|linked|registered)\b/i);
      if (!m) return null;
      return { sample: m[0] };
    }, 14, "Unexpected account-change notice", "'Your account details were updated' is often sent so you call a fake support team in a panic. If you did not make the change, ignore any number or link in the message and call the helpline printed on your card, passbook or the official app."],
    [/\b(wrong(ly)?|by mistake|mistakenly|galti se)\b.{0,50}\b(sent|transferr?ed|credited|paid|bhej\w*)\b|\b(sent|transferr?ed|credited)\b.{0,40}\b(by mistake|wrongly|mistakenly)\b|गलती से/i, 24,
      "'Sent by mistake' refund request", "Scammers send a fake credit SMS, then beg you to 'return' money sent by mistake. Check your own bank app: if nothing arrived, there is nothing to return. A real wrong transfer is reversed by the bank."],
    [/\b(reward|loyalty)\s+points?\b.{0,60}\b(expir\w*|redeem\w*|claim\w*|lapse\w*|convert\w*)\b|\bredeem\b.{0,40}\b(reward|points?)\b/i, 20,
      "Reward points bait", "'Your reward points expire today, redeem now' links lead to pages that copy your card number and OTP. Check points only in your bank's own app."],
    [(t) => {
      const m = t.match(/\b(e-?challan|challan|traffic (fine|violation|penalty)|fastag)\b/i);
      if (!m || !(badLink(t) || /\b(click|pay now|link|apk|download|kyc|recharge)\b/i.test(t))) return null;
      return { sample: m[0] };
    }, 20, "Fake traffic challan / FASTag notice", "Fake e-challan and FASTag messages carry links or app files that steal your bank details. Check fines only on echallan.parivahan.gov.in or your FASTag bank's app."],
    [(t) => {
      const m = t.match(/\b(parcel|package|shipment|courier|consignment|india post|delivery)\b.{0,80}\b(address|incomplete|undeliver\w*|failed|held|on hold|returned|redeliver\w*|customs)\b/i);
      if (!m || !(badLink(t) || /\b(click|update|confirm|pay|fee|link|within)\b/i.test(t))) return null;
      return { sample: m[0] };
    }, 20, "Fake parcel delivery problem", "'Your parcel is held, update the address' messages lead to fake courier pages that charge a small fee to steal your card details. Track parcels only in the courier's own app or website."],
    [/\b(trai|dot|department of telecom\w*)\b.{0,80}\b(disconnect\w*|block\w*|suspend\w*|deactivat\w*|illegal|case)\b|\b(sim|esim|5g)\b.{0,40}\b(upgrade|activate|activation|block\w*|deactivat\w*|swap)\b/i, 22,
      "Telecom / SIM disconnection threat", "TRAI and the Department of Telecom never call or message to cut your number. 'Upgrade to 5G or eSIM' messages are used to take over your SIM and receive your OTPs."],
    [/\b(recruitment|bharti|agniveer|enrol(l)?ment|selection|joining|appointment)\b.{0,80}\b(fee|pay|deposit|charges?|amount|security money)\b|\b(army|navy|air force|defence|military|crpf|bsf)\b.{0,40}\b(job|bharti|recruitment|vacancy)\b.{0,80}\b(fee|pay|deposit)\b/i, 26,
      "Fake recruitment fee", "The Armed Forces and government departments never charge money to get you selected or to send a joining letter. Anyone asking for a 'fee' or 'deposit' for a job is a fraud."],
    [/\b(arrears?|da hike|orop|7th (cpc|pay)|pension revision|bonus)\b.{0,80}\b(click|link|fee|verify|update|apply|claim|release)\b/i, 18,
      "Pension arrears / pay revision bait", "OROP, DA and pension arrears are credited automatically by PCDA/SPARSH. No one needs a fee, a link or your bank details to release them."],
    [/\b(new number|changed my number|my (old )?phone (is )?(broken|lost|not working)|this is my new (number|whatsapp))\b|\b(mom|mum|maa|papa|dad|beta|bhaiya|didi)\b.{0,60}\b(urgent\w*|need money|send money|emergency|help me)\b/i, 24,
      "'New number' family emergency", "Fraudsters pose as a son, daughter or relative on a 'new number' and ask for urgent money. Call the person on their old, known number before sending anything."],
    [/\b(accident|hospital|icu|arrested|in custody|police station)\b.{0,80}\b(send|transfer|pay|need)\b.{0,30}(money|₹|rs\.?|amount|immediately|urgent\w*)/i, 24,
      "Emergency money demand", "'Your relative is in hospital / with the police, pay now' calls rely on panic. Hang up and call your relative or the hospital or police station directly."],
    [/\b(stock tips?|trading group|ipo allotment|insider (tips?|info)|vip group|share market (tips?|classes)|crypto (trading|investment))\b/i, 22,
      "Stock tips / trading group", "WhatsApp and Telegram 'trading groups' show fake profits on a fake app, then block withdrawals. Invest only through a SEBI-registered broker's own app."],
    [/\b(credit card|debit card)\b.{0,60}\b(limit (increase|enhance\w*)|activate|activation|block\w*|reward|upgrade|charges? (waived|reversed)|annual fee)\b/i, 16,
      "Credit card offer or threat", "Limit increases, card upgrades and fee waivers are never done over a link or call that asks for your card number, CVV or OTP. Use your bank's own app."],
    [/\b(subsidy|pm[- ]?kisan|ration card|gas (connection|subsidy)|lpg|scholarship|yojana|scheme)\b.{0,60}\b(claim\w*|register\w*|apply|link|click|fee|pending|update)\b/i, 14,
      "Government scheme bait", "Real scheme money is paid straight to your bank account through official portals. Messages asking you to click, register or pay a fee to receive a subsidy are fraud.", true],
    [/\bcongratulations?\b.{0,80}\b(won|winner|credited|selected|eligible|approved|cashback|reward)\b/i, 10,
      "'Congratulations' bait", "A surprise 'congratulations, you have won or been selected' is the opening line of prize, loan and job scams.", true],
  ];

  const POSITIVE = [
    [/\b(no payment.{0,30}required|is free|free of (cost|charge))\b/i, "States that no payment is needed"],
    [/\b(through the exchange|official channels|record office|unit|fwo|adjutant)\b/i, "Routes via verifiable official channels"],
    [/\b(do not|don'?t|never) share (it|this|the code|the otp|your otp|otp|this otp|your pin|pin)\b/i, "Warns you never to share the code"]
  ];

  const ta = document.getElementById("ai-text");
  const out = document.getElementById("ai-output");
  const idle = document.getElementById("ai-idle");
  const resultBox = document.getElementById("ai-result");

  document.querySelectorAll(".chip[data-ex]").forEach(btn => {
    btn.addEventListener("click", () => {
      ta.value = EXEMPLARS[btn.dataset.ex];
      ta.focus();
      SFX.toast("Exemplar loaded — hit <b>Run Shield Scan</b>");
    });
  });

  let scanTimer = 0;   // pending scan; Clear and a new scan cancel it

  document.getElementById("ai-clear").addEventListener("click", () => {
    clearTimeout(scanTimer);
    resultBox.classList.remove("scanning");
    ta.value = "";
    out.style.display = "none";
    idle.style.display = "";
    ta.focus();
  });

  document.getElementById("ai-run").addEventListener("click", () => {
    const text = ta.value.trim();
    if (text.length < 12) { SFX.toast("⚠ Paste a message first (at least a sentence)."); return; }
    idle.style.display = "none";
    out.style.display = "none";
    resultBox.classList.add("scanning");
    clearTimeout(scanTimer);
    scanTimer = setTimeout(() => {
      resultBox.classList.remove("scanning");
      render(analyze(text));
    }, 550);   // the analysis itself is instant; this short pause just shows the scan
  });

  function analyze(text) {
    let score = 0;
    const flags = [];
    const hits = [];
    for (const [test, w, title, why, weak] of SIGS) {
      let hit = null;
      if (test instanceof RegExp) { const m = text.match(test); if (m) hit = { sample: m[0] }; }
      else hit = test(text);
      if (hit) hits.push({ w: hit.w || w, title, why, weak, sample: hit.sample });
    }
    for (const h of hits.length > 1 ? hits : hits.filter((x) => !x.weak)) {
      score += h.w; flags.push({ title: h.title, why: h.why, sample: h.sample });
    }
    // "blocked / suspended / disconnected" plus a deadline is the classic phishing pair
    if (THREAT.test(text) && DEADLINE.test(text) && hits.length > 1) score += 16;
    const good = [];
    const asksOtp = hits.some((h) => h.title === SIGS[0][2]);
    for (const [re, note] of POSITIVE) {
      if (note === POSITIVE[2][1] && asksOtp) continue;   // a scam that asks for the OTP gets no credit for "do not share"
      if (re.test(text)) { good.push(note); score -= 6; }
    }
    score = Math.max(2, Math.min(99, score));
    if (flags.length === 0) score = Math.min(score, 12);
    return blend({ score, flags, good }, text);
  }

  /* The on-device AI model (js/scan-ai.js) reads the whole message and gives the chance it
     is a scam. The rules above explain the red flags; the model catches scams written in
     ways no rule covers, and calms rules that fire on a genuine message. */
  function blend(res, text) {
    const ai = window.SF_SCAN_AI && window.SF_SCAN_AI.predict(text);
    if (!ai) return res;
    // signs of a genuine sender: it points only to official sites, or it warns rather than asks
    let calm = 0;
    const links = text.match(/\b(?:https?:\/\/|www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)+\.(?:gov\.in|nic\.in)\b/gi);
    if (links && !badLink(text)) calm++;
    if (/\b(do not|don'?t|never) share\b|\bif (this|it) was you\b|\bno action (is )?(needed|required)\b|\b(never|does not|doesn'?t|will not) (ask|charge|call)\w*\b|\b(cautions?|beware|advisory|be alert)\b|\bas requested\b|किसी (के साथ|से) साझा न|शेयर न कर/i.test(text)) calm++;
    const m = Math.round(ai.p * 100 * Math.pow(0.65, calm)), r = res.score;
    let score;
    if (m >= 50) score = Math.max(r, Math.round(m * 0.9 + r * 0.1), r >= 30 ? Math.min(99, r + 10) : 0);
    else if (m < 35 && r < 60) score = Math.round(r * 0.5);
    else score = Math.round(r * 0.8 + m * 0.2);
    score = Math.max(2, Math.min(99, score));
    if (m >= 50) {
      res.flags.unshift({ title: "Shield AI: reads like a scam",
        why: `The on-device AI model rates this message ${m}% likely to be a scam, judging its wording, requests and tone against ${window.SF_SCAN_MODEL.n} known scam and genuine messages.`,
        sample: ai.why.join(" · ") || "…", ai: true });
    } else if (m < 15 && res.flags.length) {
      res.good.push("Shield AI: the message as a whole reads like a genuine one");
    }
    res.score = score;
    res.ai = m;
    return res;
  }
  window.SF_SCAN_RULES = (text) => analyze(text);

  function render({ score, flags, good }) {
    const verdict = score >= 60 ? ["FRAUD — DO NOT ENGAGE", "v-danger", "#ff4d5e"]
      : score >= 30 ? ["SUSPICIOUS — VERIFY FIRST", "v-warn", "#ffa53e"]
      : flags.length ? ["LOW RISK — STAY ALERT", "v-safe", "#2ee6a8"]
      : ["NO KNOWN SIGNATURES", "v-safe", "#2ee6a8"];
    const C = 2 * Math.PI * 84;
    out.innerHTML = `
      <div class="gauge-wrap">
        <svg class="gauge" viewBox="0 0 200 130">
          <path class="track" d="M 16 116 A 84 84 0 0 1 184 116" fill="none" stroke-width="14"/>
          <path class="fill" id="g-fill" d="M 16 116 A 84 84 0 0 1 184 116" fill="none" stroke-width="14"
                stroke="${verdict[2]}" stroke-dasharray="${C / 2}" stroke-dashoffset="${C / 2}"/>
          <text x="100" y="98" text-anchor="middle" class="gauge-num" fill="${verdict[2]}" style="font-size:38px;font-weight:900">${score}</text>
          <text x="100" y="120" text-anchor="middle" fill="var(--mut)" style="font-size:11px">RISK SCORE / 100</text>
        </svg>
        <div class="gauge-verdict ${verdict[1]}">${verdict[0]}</div>
      </div>
      <div class="flag-list">
        ${flags.map((f, i) => `
          <div class="flag" style="animation-delay:${0.15 + i * 0.09}s">
            <span class="fi">🚩</span>
            <span><b>${f.title}</b>
            ${f.ai ? `<span>${f.why} Weighed most: “<span data-v translate="no">${escapeHtml(f.sample.slice(0, 90))}</span>”</span></span>`
              : `<span>Matched: “<span data-v translate="no">${escapeHtml(f.sample.slice(0, 60))}${f.sample.length > 60 ? "…" : ""}</span>” — ${f.why}</span></span>`}
          </div>`).join("")}
        ${good.map((g, i) => `
          <div class="flag ok" style="animation-delay:${0.15 + (flags.length + i) * 0.09}s">
            <span class="fi">✅</span><span><b>${g}</b></span>
          </div>`).join("")}
        ${flags.length === 0 ? `
          <div class="flag ok"><span class="fi">✅</span>
          <span><b>No known fraud signatures matched</b>
          <span>Stay alert anyway: new scripts appear constantly. Verify sender identity via official channels before acting on any request involving money or data.</span></span></div>` : ""}
      </div>
      ${score >= 30 ? `
        <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:20px">
          <a class="btn btn-red btn-sm" href="emergency.html">🚨 Emergency protocol</a>
          <a class="btn btn-ghost btn-sm" href="https://cybercrime.gov.in" target="_blank" rel="noopener">Report on cybercrime.gov.in ↗</a>
          <a class="btn btn-ghost btn-sm" href="tel:1930">📞 Call 1930</a>
        </div>` : ""}`;
    out.style.display = "block";
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const fill = document.getElementById("g-fill");
      fill.style.strokeDashoffset = String((C / 2) * (1 - score / 100));
    }));
  }

  function escapeHtml(s) {
    return s.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  SFX.reveal(); SFX.addGlares();
})();
