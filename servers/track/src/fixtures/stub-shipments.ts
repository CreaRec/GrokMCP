import type { TrackingResult } from "../types.js";

/** Fixture tracking payloads for the stub provider (no live keys). */
export const stubShipments: Record<string, TrackingResult> = {
  "1Z999AA10123456784": {
    carrier: "ups",
    trackingNumber: "1Z999AA10123456784",
    status: "in_transit",
    statusRaw: "In Transit",
    service: "UPS Ground",
    lastLocation: "Dallas, TX, US",
    estimatedDelivery: "2026-12-05T18:00:00-06:00",
    events: [
      {
        time: "2026-12-03T08:15:00-06:00",
        location: "Dallas, TX, US",
        description: "Departed from facility",
      },
      {
        time: "2026-12-02T21:40:00-06:00",
        location: "Memphis, TN, US",
        description: "Arrived at facility",
      },
    ],
  },
  "794612345678": {
    carrier: "fedex",
    trackingNumber: "794612345678",
    status: "out_for_delivery",
    statusRaw: "On FedEx vehicle for delivery",
    service: "FedEx Express Saver",
    lastLocation: "Austin, TX, US",
    estimatedDelivery: "2026-12-03T20:00:00-06:00",
    events: [
      {
        time: "2026-12-03T07:05:00-06:00",
        location: "Austin, TX, US",
        description: "On FedEx vehicle for delivery",
      },
      {
        time: "2026-12-02T23:10:00-06:00",
        location: "Austin, TX, US",
        description: "At local FedEx facility",
      },
    ],
  },
  "9400111899223344556677": {
    carrier: "usps",
    trackingNumber: "9400111899223344556677",
    status: "delivered",
    statusRaw: "Delivered, In/At Mailbox",
    service: "USPS Priority Mail",
    lastLocation: "HOUSTON, TX 77002",
    deliveredAt: "2026-12-01T14:22:00-06:00",
    events: [
      {
        time: "2026-12-01T14:22:00-06:00",
        location: "HOUSTON, TX 77002",
        description: "Delivered, In/At Mailbox",
      },
      {
        time: "2026-12-01T08:01:00-06:00",
        location: "HOUSTON, TX 77002",
        description: "Out for Delivery",
      },
    ],
  },
  EJ123456789US: {
    carrier: "usps",
    trackingNumber: "EJ123456789US",
    status: "pre_transit",
    statusRaw: "Shipping Label Created, USPS Awaiting Item",
    service: "Priority Mail Express International",
    lastLocation: "ORIGIN POST OFFICE",
    events: [
      {
        time: "2026-12-02T11:00:00-05:00",
        location: "NEW YORK, NY 10001",
        description: "Shipping Label Created, USPS Awaiting Item",
      },
    ],
  },
  "123456789012": {
    carrier: "fedex",
    trackingNumber: "123456789012",
    status: "exception",
    statusRaw: "Delivery exception",
    service: "FedEx Ground",
    lastLocation: "Chicago, IL, US",
    events: [
      {
        time: "2026-12-03T09:30:00-06:00",
        location: "Chicago, IL, US",
        description: "Delivery exception — recipient not available",
      },
    ],
  },
};
