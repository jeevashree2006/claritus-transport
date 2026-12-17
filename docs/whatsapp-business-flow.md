# Claritas Transport: WhatsApp Business message flow

**Business:** Claritas Recyclers

**Use case:** Utility messages only. We contact our own registered transport vendors (transporters)
about loads, bookings and delivery proof. There is no marketing and no bulk messaging to the public.

---

## 1. Who we message

- Only transporters listed in our transporter master, added by our admin team.
- Each requirement (load) goes to 4–5 transporters at most.
- Transporters can reply with buttons or text, or ask for a call back.

## 2. Message flow

```
Admin creates a transport requirement in our system
        │
        ▼
[Template] transport_language_select ──► transporter picks Tamil or English (asked once)
        │
        ▼
[Template] transport_enquiry ──► "New load ready, is a truck available?"
        │        buttons: Truck available / No truck / Call me
        │
        ├── no reply ──► [Template] transport_enquiry_reminder
        │
        ▼
Transporter replies with a rate (chat, within the 24-hour window)
        │
        ▼
Our admin approves the rate (a person decides, not the system)
        │
        ▼
[Template] transport_trip_details ──► "Your rate is confirmed, please send the truck number"
        │        transporter sends vehicle and driver details (chat)
        ▼
Trip runs: Loaded → Departed → Reached → Unloaded (chat updates)
        │
        ▼
[Template] transport_pod_request ──► "Please send a photo of the signed delivery copy"
        │        transporter sends the photo/PDF (chat)
        ▼
Our admin checks the proof of delivery, then pays the transporter
```

**Rules we follow:**

- A conversation is only started, or restarted after 24 hours of silence, with a Meta-approved
  **Utility** template.
- Inside the 24-hour window we send normal chat messages with reply buttons.
- "Call me" or any question we can't answer is handed to a named staff member to call back.

## 3. Templates

All templates are in category **Utility**, in **Tamil (ta)** and **English (en)** under the same name.
The full texts, variables and button titles are in `docs/whatsapp-templates.md`.

| Template name | When it is sent | Variables |
| --- | --- | --- |
| `transport_language_select` | First contact with a transporter (bilingual, English only) | none |
| `transport_enquiry` | A new load is available | requirement no, route, distance, material, quantity, vehicle type, loading date |
| `transport_enquiry_reminder` | The transporter has not replied to the enquiry | requirement no, route, loading date |
| `transport_trip_details` | Our admin has approved the transporter's rate | requirement no, route, approved rate, loading date |
| `transport_pod_request` | Delivery is due; we ask for proof of delivery | requirement no, route |

## 4. Where templates and replies are stored

| What | Where |
| --- | --- |
| **Approved templates** | In Meta, under WhatsApp Manager → Message templates. Our server only stores the template **names** (in its configuration file) and sends the variables. |
| **Message texts in our code** | `server/src/modules/agent/agent.messages.js` (the same texts as the templates, plus the in-window chat messages and buttons) |
| **Every message sent and received** | Our own MySQL database, table `agent_messages`: direction (in/out), phone, text, template variables, buttons, delivery status (sent/delivered/read/failed), WhatsApp message id and time |
| **Each transporter's conversation per load** | Table `agent_contacts` (linked to the requirement and the transporter) |
| **Language preference** | Table `agent_transporter_prefs` |
| **Proof-of-delivery photos/PDFs** | Table `agent_documents` (the file itself is stored in the database) |

## 5. How replies reach us

- Transporter replies and delivery receipts arrive on our webhook: `https://<our-server>/api/whatsapp/webhook`.
- Every webhook call is checked against Meta's `X-Hub-Signature-256` signature using our app secret,
  and calls that fail the check are rejected.
- Messages are sent through the official **WhatsApp Cloud API** (Meta Graph API).
- Only our signed-in admin staff can view the messages, in our internal system.
