export type PatientCareStatus = {
  kind: "admission_pending" | "admitted" | "discharge_pending";
  requestNumber?: string;
  admissionNumber?: string;
  wardName?: string;
  bedNumber?: string;
};

type CareStatusAdmission = {
  admissionNumber: string;
  status: string;
  bed: { bedNumber: string; ward: { name: string } };
};

type CareStatusRequest = {
  requestNumber: string;
  status: string;
};

export function getPatientCareStatus(
  requests: CareStatusRequest[],
  admissions: CareStatusAdmission[],
): PatientCareStatus | undefined {
  const admission = admissions.find((item) => item.status === "admitted" || item.status === "discharge_initiated");
  if (admission) {
    return {
      kind: admission.status === "discharge_initiated" ? "discharge_pending" : "admitted",
      admissionNumber: admission.admissionNumber,
      wardName: admission.bed.ward.name,
      bedNumber: admission.bed.bedNumber,
    };
  }
  const request = requests.find((item) => item.status === "pending_admission" || item.status === "hmo_pending");
  return request ? { kind: "admission_pending", requestNumber: request.requestNumber } : undefined;
}
