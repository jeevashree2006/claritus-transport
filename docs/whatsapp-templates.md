# WhatsApp message templates (Tamil, English and Telugu)

WhatsApp only lets the agent start a conversation, or write after 24 hours of silence, with a
**template approved by Meta**. Inside the 24 hours (for example right after a transporter taps a
button) the agent sends normal chat messages with buttons and lists, and no template is needed.

Create these in **WhatsApp Manager → Message templates**, category **Utility**. Each template is
added three times under the **same name**: with language **Tamil (ta)**, **English (en)** and **Telugu (te)**.
The language question is added once, in English, because it lists all three languages. Telugu
templates are optional: until one is approved, Telugu transporters get the chat message instead
(delivered inside the 24-hour window).

Rules that keep the agent and the templates in step:

- There is **no "Call me" button** any more. Enquiry, reminder and POD-rejected templates have only the buttons listed below, and the trip-details template has none. A template that was approved earlier with a Call me button keeps showing it until you create it again without it.

- The template **name** must match the setting in `server/.env` (defaults shown below).
- The **body variables** `{{1}}`, `{{2}}`, ... must be in the order listed. The agent fills them in the
  transporter's language.
- The **quick-reply buttons** must have exactly these titles, in this order: the agent recognises a tap
  by its title. Text after an emoji counts, so copy the titles as they are.
- Until a template is approved, the agent sends the same message as a chat message. It is only delivered
  if the transporter wrote to the business number in the last 24 hours.

The texts below match `server/src/modules/agent/agent.messages.js`. Change both together.

---

## 1. `transport_language_select` (setting `WHATSAPP_TEMPLATE_LANGUAGE_SELECT`)

English (en) only. No variables.

```
வணக்கம் 🙏 Claritas Recyclers-ல இருந்து பேசறோம்.
எந்த மொழியில பேசலாம்?

నమస్కారం 🙏 Claritas Recyclers నుండి మాట్లాడుతున్నాం.
ఏ భాషలో మాట్లాడాలి?

Hello 🙏 This is Claritas Recyclers.
Which language do you prefer?
```

Quick replies: `தமிழ்` · `తెలుగు` · `English`

If this template was approved earlier with two buttons, create it again (or a new version) with the
three buttons above.

## 2. `transport_enquiry` (setting `WHATSAPP_TEMPLATE_ENQUIRY`)

Variables: `{{1}}` requirement no · `{{2}}` route · `{{3}}` distance · `{{4}}` material ·
`{{5}}` quantity · `{{6}}` vehicle type · `{{7}}` loading date

Tamil (ta)
```
வணக்கம் 🙏
புது லோடு இருக்கு 🚛

📍 {{2}} ({{3}})
📦 {{4}} · {{5}}
🚚 {{6}}
📅 {{7}}
🔖 {{1}}

வண்டி கிடைக்குமா?
```
Quick replies: `✅ வண்டி இருக்கு` · `❌ வண்டி இல்ல`

English (en)
```
Hello 🙏
New load ready 🚛

📍 {{2}} ({{3}})
📦 {{4}} · {{5}}
🚚 {{6}}
📅 {{7}}
🔖 {{1}}

Is a truck available?
```
Quick replies: `✅ Truck available` · `❌ No truck`

Telugu (te)
```
నమస్కారం 🙏
కొత్త లోడ్ ఉంది 🚛

📍 {{2}} ({{3}})
📦 {{4}} · {{5}}
🚚 {{6}}
📅 {{7}}
🔖 {{1}}

వాహనం దొరుకుతుందా?
```
Quick replies: `✅ వాహనం ఉంది` · `❌ వాహనం లేదు`

## 3. `transport_enquiry_reminder` (setting `WHATSAPP_TEMPLATE_REMINDER`)

Variables: `{{1}}` requirement no · `{{2}}` route · `{{3}}` loading date

Tamil (ta)
```
{{2}} லோடுக்கு ({{3}}) இன்னும் உங்க பதில் வரல 🙂
வண்டி இருக்கா?
🔖 {{1}}
```
Quick replies: `✅ வண்டி இருக்கு` · `🙅 இந்த லோடு வேணாம்`

English (en)
```
We're still waiting for your answer for {{2}} ({{3}}) 🙂
Do you have a truck?
🔖 {{1}}
```
Quick replies: `✅ Truck available` · `🙅 Skip this load`

Telugu (te)
```
{{2}} లోడ్ ({{3}}) కోసం మీ సమాధానం ఇంకా రాలేదు 🙂
వాహనం ఉందా?
🔖 {{1}}
```
Quick replies: `✅ వాహనం ఉంది` · `🙅 ఈ లోడ్ వద్దు`

## 4. `transport_trip_details` (setting `WHATSAPP_TEMPLATE_TRIP_DETAILS`)

Variables: `{{1}}` requirement no · `{{2}}` route · `{{3}}` approved rate · `{{4}}` loading date

Tamil (ta)
```
நல்ல செய்தி 🎉 உங்க {{3}} ஓகே ஆயிடுச்சு!
{{2}}, {{4}}
🔖 {{1}}

வண்டி நம்பர் அனுப்புங்க
(உதா: TN 70 AB 4521)
```

English (en)
```
Good news 🎉 Your rate of {{3}} is confirmed!
{{2}}, {{4}}
🔖 {{1}}

Please send the truck number
(e.g. TN 70 AB 4521)
```

Telugu (te)
```
శుభవార్త 🎉 మీ {{3}} రేటు ఓకే అయింది!
{{2}}, {{4}}
🔖 {{1}}

వాహనం నంబర్ పంపండి
(ఉదా: TN 70 AB 4521)
```

## 5. `transport_pod_request` (setting `WHATSAPP_TEMPLATE_POD_REQUEST`)

Variables: `{{1}}` requirement no · `{{2}}` route

Tamil (ta)
```
டெலிவரி ஆயிடுச்சா? 📦
{{2}} · {{1}}

கையெழுத்து, சீல் போட்ட ரிசீவ்டு காப்பியை போட்டோ எடுத்து இங்கயே அனுப்புங்க 📸
```
Quick replies: `📸 இப்போ அனுப்பறேன்` · `🕘 நாளைக்கு தரேன்`

English (en)
```
Is the delivery done? 📦
{{2}} · {{1}}

Please take a photo of the signed and stamped received copy and send it here 📸
```
Quick replies: `📸 Sending now` · `🕘 Tomorrow`

Telugu (te)
```
డెలివరీ అయిందా? 📦
{{2}} · {{1}}

సంతకం, స్టాంప్ వేసిన రిసీవ్డ్ కాపీ ఫోటో తీసి ఇక్కడే పంపండి 📸
```
Quick replies: `📸 ఇప్పుడు పంపుతా` · `🕘 రేపు ఇస్తా`

## 6. `transport_pod_rejected` (setting `WHATSAPP_TEMPLATE_POD_REJECTED`)

Sent when the admin rejects a POD. Variables: `{{1}}` requirement no · `{{2}}` route · `{{3}}` reason
(the admin's note; "it was not clear" / "தெளிவா தெரியல" when they gave none)

Tamil (ta)
```
இந்த போட்டோ ஏத்துக்க முடியல 😕
காரணம்: {{3}}
{{2}} · {{1}}
சீல், கையெழுத்து தெளிவா தெரியற மாதிரி மறுபடி அனுப்புங்க 📸
```
Quick replies: `📸 மறுபடி அனுப்பறேன்`

English (en)
```
We couldn't accept this photo 😕
Reason: {{3}}
{{2}} · {{1}}
Please send it again with the stamp and signature clearly visible 📸
```
Quick replies: `📸 Send again`

Telugu (te)
```
మీ POD తిరస్కరించబడింది ❌
కారణం: {{3}}
{{2}} · {{1}}
సరైన POD మళ్లీ పంపండి (స్టాంప్, సంతకం స్పష్టంగా కనిపించాలి) 📸
```
Quick replies: `📸 మళ్లీ పంపుతా`

## 7. `daily_requirements_report` (setting `WHATSAPP_TEMPLATE_DAILY_REPORT`)

The day's requirements as a PDF, sent to the MD (**Settings → Daily report**). English only, category Utility.
**Header: Document** (upload any PDF as the sample). Variables: `{{1}}` date · `{{2}}` requirements today ·
`{{3}}` in progress · `{{4}}` completed. No buttons.

```
Daily requirements report for {{1}}.
Requirements today: {{2}}, in progress: {{3}}, completed: {{4}}.
The attached PDF shows the stage of each requirement.
```

Until it is approved, the PDF goes as a normal document, which only arrives if the MD wrote to the business
number in the last 24 hours.

---

## Who transporters are told to call

When a transporter asks something the agent can't answer from the trip details (advance, payment
date, exact address, ...) or taps **Call me**, the agent replies with the name and phone number set in
**Settings → WhatsApp chat**. With no phone number set, it says "our team will call you" and the
question shows in the requirement's history for the admin.
