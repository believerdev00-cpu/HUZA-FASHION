import { StaffRole } from "@/generated/prisma/enums";

// What each staff role may see and do (brief, section 6).
// Every admin page and server action checks these on the SERVER; hiding a
// button is never enough. Queries for a role must also leave out the fields
// it may not see (e.g. no address or phone in a tailor's order list).

const { DIRECTOR, TAILOR, SALES, DELIVERY } = StaffRole;

export const PERMISSIONS = {
  // Collection and stock
  manageCollection: [DIRECTOR],
  // Orders
  viewAllOrders: [DIRECTOR, SALES],
  viewOrdersToSew: [DIRECTOR, TAILOR],
  viewAssignedDeliveries: [DIRECTOR, DELIVERY],
  markReady: [DIRECTOR, TAILOR],
  markDelivered: [DIRECTOR, DELIVERY],
  changeOrderStatus: [DIRECTOR, SALES],
  cancelOrder: [DIRECTOR, SALES],
  // Client details. Delivery staff only see contact details of orders
  // assigned to them; tailors never see them.
  viewClientContact: [DIRECTOR, SALES, DELIVERY],
  // Tailors need measurements to sew. Delivery staff never see them.
  // (Sales: not given for now — the brief only lists contact and prices.)
  viewClientMeasurements: [DIRECTOR, TAILOR],
  // Custom designs and payments
  priceCustomDesigns: [DIRECTOR, SALES],
  viewPayments: [DIRECTOR, SALES],
  // Checking a MoMo transaction against Huza's MoMo statement.
  verifyPayments: [DIRECTOR, SALES],
  recordCashPayment: [DIRECTOR, SALES, DELIVERY],
  recordRefund: [DIRECTOR],
  // Business
  manageDelivery: [DIRECTOR],
  manageContent: [DIRECTOR],
  viewReports: [DIRECTOR],
  manageSettings: [DIRECTOR],
  manageStaff: [DIRECTOR],
} as const satisfies Record<string, readonly StaffRole[]>;

export type Permission = keyof typeof PERMISSIONS;

export function can(role: StaffRole, permission: Permission): boolean {
  return (PERMISSIONS[permission] as readonly StaffRole[]).includes(role);
}
