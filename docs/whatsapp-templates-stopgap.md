# WhatsApp stopgap templates (Tamil + English)

Create these in WhatsApp Manager under **Claritas Recyclers pvt ltd** (+1 555-836-8747), category **Utility**. They are only needed until business verification is approved; after that the app sends these as normal chat.

Also create **`transport_enquiry_reminder` in English** (same text as the Tamil reminder): the app looks for that exact name, and the current English one is named `_v2`.

---

## A. Quotation step

### 1. `transport_rate_ask` (asks for the rate after "வண்டி இருக்கு")
Variables: {{1}} load number

**Tamil (ta)**
```
சூப்பர் 👍 லோடு நம்பர் {{1}}-க்கு உங்க மொத்த ரேட் என்ன?
எல்லா செலவும் சேர்த்து டைப் பண்ணுங்க (உதா: 45000).
```
**English (en)**
```
Great 👍 What is your total rate for load {{1}}?
Please type it including all charges (e.g. 45000).
```
Buttons: none

### 2. `transport_rate_received` (thanks, rate noted)
Variables: {{1}} amount · {{2}} load number

**Tamil (ta)**
```
நன்றி 🙏 உங்க ரேட் {{1}} லோடு {{2}}-க்கு குறிச்சுக்கிட்டோம்.
ஓகே ஆனதும் உடனே சொல்றோம்.
```
**English (en)**
```
Thank you 🙏 We have noted your rate of {{1}} for load {{2}}.
We will tell you as soon as it is confirmed.
```

### 3. `transport_rate_confirm` (checks a short amount, e.g. "56" means ₹56,000)
Variables: {{1}} what they typed · {{2}} full amount

**Tamil (ta)**
```
நீங்க அனுப்பின {{1}}-னா {{2}} தானே?
கீழே உள்ள பட்டனை அழுத்துங்க.
```
Buttons: `👍 ஆமா, சரி` · `✏️ இல்ல, மாத்தறேன்`

**English (en)**
```
You sent {{1}}. Does that mean {{2}}?
Please tap a button below.
```
Buttons: `👍 Yes, correct` · `✏️ No, change it`

### 4. `transport_rate_high` (rate looks too high)
Variables: {{1}} amount · {{2}} load number

**Tamil (ta)**
```
லோடு {{2}}-க்கு நீங்க அனுப்பின ரேட் {{1}} ரொம்ப அதிகமா இருக்கு 🤔
இது சரியான ரேட் தானா?
```
Buttons: `👍 ஆமா, சரி` · `✏️ இல்ல, மாத்தறேன்`

**English (en)**
```
The rate {{1}} looks very high for load {{2}} 🤔
Is that the right rate?
```
Buttons: `👍 Yes, correct` · `✏️ No, change it`

### 5. `transport_not_picked` (another truck was chosen)
Variables: {{1}} route · {{2}} loading date

**Tamil (ta)**
```
இந்த தடவை {{1}} ரூட் ({{2}}) லோடுக்கு வேற வண்டி எடுத்துட்டோம்.
உங்க ரேட்டுக்கு நன்றி, அடுத்த லோடுக்கு கூப்பிடறோம் 🙏
```
**English (en)**
```
For {{1}} ({{2}}) we went with another truck this time.
Thanks for your rate, we will ask you for the next load 🙏
```

---

## B. Booking step (after the rate is approved)

### 6. `transport_ask_driver`
Variables: {{1}} load number

**Tamil (ta)**
```
லோடு {{1}}-க்கு வண்டி நம்பர் வந்துடுச்சு 👍
டிரைவர் யாரு?
```
Buttons: `🙋 நானே ஓட்டறேன்` · `👤 வேற டிரைவர்`

**English (en)**
```
We got the truck number for load {{1}} 👍
Who is driving?
```
Buttons: `🙋 I'm driving` · `👤 Another driver`

### 7. `transport_ask_driver_details`
Variables: {{1}} load number

**Tamil (ta)**
```
லோடு {{1}}-க்கு டிரைவர் பேரும் போன் நம்பரும் அனுப்புங்க.
(உதா: ரவி 98765 43210)
```
**English (en)**
```
Please send the driver's name and phone number for load {{1}}.
(e.g. Ravi 98765 43210)
```

### 8. `transport_ask_time`
Variables: {{1}} loading date · {{2}} load number

**Tamil (ta)**
```
வணக்கம், {{1}} அன்று லோடிங்குக்கு எத்தனை மணிக்கு வருவீங்க? (லோடு {{2}})
கீழே தேர்ந்தெடுங்க இல்லனா டைப் பண்ணுங்க.
```
Buttons: `🌅 காலை 6 மணி` · `☀️ காலை 9 மணி` · `🕑 வேற டைம்`

**English (en)**
```
What time will you reach for loading on {{1}}? (load {{2}})
Pick one below or type the time.
```
Buttons: `🌅 6 AM` · `☀️ 9 AM` · `🕑 Other time`

### 9. `transport_confirm_trip`
Variables: {{1}} truck no · {{2}} driver and mobile · {{3}} date and time · {{4}} route

**Tamil (ta)**
```
சரியா பாருங்க 👇
🚚 வண்டி: {{1}}
👤 டிரைவர்: {{2}}
⏰ நேரம்: {{3}}
📍 ரூட்: {{4}}
எல்லாம் சரியா இருந்தா கீழே அழுத்துங்க.
```
Buttons: `✅ சரி` · `✏️ மாத்தணும்`

**English (en)**
```
Please check 👇
🚚 Truck: {{1}}
👤 Driver: {{2}}
⏰ Time: {{3}}
📍 Route: {{4}}
If everything is correct, tap below.
```
Buttons: `✅ Correct` · `✏️ Change`

### 10. `transport_booking_confirmed`
Variables: {{1}} route · {{2}} loading date

**Tamil (ta)**
```
புக்கிங் கன்ஃபார்ம் ✅ {{1}} ரூட், {{2}} அன்று லோடிங்.
நல்லபடியா போயிட்டு வாங்க 🙏
```
**English (en)**
```
Booking confirmed ✅ {{1}}, loading on {{2}}.
Have a safe trip 🙏
```

### Sample values for Meta's review
| Variable | Tamil | English |
|---|---|---|
| Load number | REQ-0069 | REQ-0069 |
| Amount | ₹45,000 | ₹45,000 |
| Typed short amount | 45 | 45 |
| Route | சென்னை → பெங்களூரு | Chennai → Bengaluru |
| Loading date | வியாழன், 17 டிசம்பர் | Thu, 17 Dec |
| Truck no | TN 70 AB 4521 | TN 70 AB 4521 |
| Driver | ரவி · 98765 43210 | Ravi · 98765 43210 |
| Date and time | 17 டிசம்பர், காலை 9 மணி | 17 Dec, 9 AM |

---

## How to add a new template in Meta
1. Open **business.facebook.com**, then **WhatsApp Manager**.
2. At the top, make sure the account is **Claritas Recyclers pvt ltd** (the one that owns +1 555-836-8747).
3. Go to **Message templates**, then **Create template**.
4. **Category:** choose **Utility**.
5. **Name:** type the exact name, e.g. `transport_rate_ask` (lowercase, with underscores).
6. **Language:** choose **Tamil**.
7. **Body:** paste the Tamil text. `{{1}}`, `{{2}}` are typed exactly like that, or added with **"+ Add variable"**.
8. **Buttons**, if the template has them: **Add button → Quick reply**, and type each title exactly as given, emoji included.
9. **Samples:** fill in a sample for each variable from the table above.
10. Click **Submit**.
11. Same name again: **Create template**, same name, **Language: English**, paste the English text and its buttons, then **Submit**.
12. Wait for the status to change from **In review** to **Active**, usually a few minutes to 24 hours.

When they show **Active**, tell the developer/Claude "templates approved" so the code is switched to send these replies as templates.

**Reminder:** business verification fixes all of this without any templates or code changes. These templates are just a stopgap until then.