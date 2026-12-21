import mongoose from 'mongoose';

const WebhookEventSchema = new mongoose.Schema(
  {
    eventId: { type: String, required: true },
    provider: { type: String, required: true },
    event: { type: String, required: true },
    createdAt: { type: Date, default: Date.now }
  },
  { collection: 'webhookevents' }
);

WebhookEventSchema.index({ eventId: 1, provider: 1 }, { unique: true });

const WebhookEvent =
  mongoose.models.WebhookEvent || mongoose.model('WebhookEvent', WebhookEventSchema);
export default WebhookEvent;
