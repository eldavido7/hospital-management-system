import type { LabRequestDto } from "@/lib/client/types/laboratory";

function escapeHtml(value: string | number | null | undefined) {
  return String(value ?? "—")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function formatTimestamp(value?: string) {
  return value ? new Date(value).toLocaleString() : "—";
}

function statusLabel(status: LabRequestDto["status"]) {
  if (status === "authorized") return "Ready for work";
  if (status === "awaiting_authorization") return "Awaiting HMO authorization";
  return status.replaceAll("_", " ");
}

function renderLabReport(request: LabRequestDto) {
  const isDirectLab =
    !request.doctorId || request.routingTarget === "diagnostic_only";
  const resultEnteredBy = Array.from(
    new Set(
      request.tests
        .map((test) => test.resultEnteredBy?.trim())
        .filter((name): name is string => Boolean(name)),
    ),
  );
  const payer =
    request.patientType === "hmo"
      ? `HMO${request.hmoProvider ? ` · ${request.hmoProvider}` : ""}`
      : "Cash";
  const bill = request.billId
    ? `${request.billId}${request.billStatus ? ` · ${request.billStatus}` : ""}`
    : "No bill";
  const billAmount =
    request.billTotal === undefined
      ? ""
      : ` · ₦${request.billTotal.toLocaleString()}`;
  const requestDetails = [
    ["Request #", request.id],
    ["Status", statusLabel(request.status)],
    ["Requested by", request.requestedBy],
    [
      "Requesting doctor",
      isDirectLab ? "None (Walk-In / Direct Lab)" : request.doctorName,
    ],
    ["Payer", payer],
    ["Bill", `${bill}${billAmount}`],
    ...(request.admissionNumber
      ? [
          [
            "Admission",
            `${request.admissionNumber} · ${request.admissionWard ?? "Ward not set"} / Bed ${request.admissionBed ?? "—"}`,
          ],
        ]
      : []),
  ];

  const testSections = request.tests
    .map((test) => {
      const authorization =
        request.patientType === "hmo"
          ? `<span class="authorization">HMO: ${escapeHtml(test.authorizationStatus.replaceAll("_", " "))}</span>`
          : "";
      const results =
        test.parameterResults.length > 0
          ? `<table>
              <thead><tr><th>Parameter</th><th>Result</th><th>Unit</th><th>Reference range</th><th>Flag</th></tr></thead>
              <tbody>${test.parameterResults
                .map(
                  (parameter) => `<tr>
                    <td>${escapeHtml(parameter.name)}</td>
                    <td>${escapeHtml(parameter.result || "—")}</td>
                    <td>${escapeHtml(parameter.unit)}</td>
                    <td>${escapeHtml(parameter.normalRange)}</td>
                    <td>${parameter.isAbnormal ? "Abnormal" : "Normal"}</td>
                  </tr>`,
                )
                .join("")}</tbody>
            </table>`
          : `<p><strong>Overall result:</strong> ${escapeHtml(test.result)}</p>`;
      const notes = test.resultNotes
        ? `<p class="notes"><strong>Test notes:</strong> ${escapeHtml(test.resultNotes)}</p>`
        : "";

      return `<section class="test-block">
        <div class="test-heading">
          <div><h2>${escapeHtml(test.name)}</h2><p class="category">${escapeHtml(test.category)}</p></div>
          ${authorization}
        </div>
        ${results}
        ${notes}
      </section>`;
    })
    .join("");

  const requestNotes = request.notes
    ? `<section class="notes"><h2>Request notes</h2><p>${escapeHtml(request.notes)}</p></section>`
    : "";
  const finalNotes = request.results
    ? `<section class="notes"><h2>Final report notes</h2><p>${escapeHtml(request.results)}</p></section>`
    : "";

  return `<!doctype html>
    <html lang="en">
      <head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <title>Laboratory Result Report · ${escapeHtml(request.id)}</title>
        <style>
          @page { size: A4; margin: 0; }
          * { box-sizing: border-box; }
          html, body { margin: 0; padding: 0; background: #fff; color: #111827; }
          body { font: 10pt/1.45 Arial, Helvetica, sans-serif; }
          .report { width: 100%; padding: 12mm; }
          .hospital-header { border-bottom: 2px solid #111827; margin-bottom: 18px; padding-bottom: 12px; text-align: center; }
          .hospital-header h1 { font-size: 20pt; line-height: 1.2; margin: 0 0 4px; }
          .hospital-header p { margin: 2px 0; }
          .request-number { color: #374151; font-size: 9pt; }
          .details { display: grid; grid-template-columns: 1fr 1fr; gap: 18px; margin-bottom: 16px; }
          .details h2, .notes h2 { font-size: 11pt; margin: 0 0 6px; }
          .details p, .notes p { margin: 3px 0; white-space: pre-wrap; overflow-wrap: anywhere; }
          .timestamps { border: 1px solid #d1d5db; display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; margin: 14px 0; padding: 10px; }
          .timestamps p { margin: 0; overflow-wrap: anywhere; }
          .test-block { border-top: 1px solid #d1d5db; margin-top: 14px; padding-top: 10px; break-inside: avoid; page-break-inside: avoid; }
          .test-heading { align-items: flex-start; display: flex; justify-content: space-between; gap: 12px; }
          .test-heading h2 { font-size: 12pt; margin: 0; }
          .category { color: #4b5563; margin: 2px 0 8px; }
          .authorization { border: 1px solid #d1d5db; border-radius: 12px; font-size: 8pt; padding: 2px 7px; white-space: nowrap; }
          table { border-collapse: collapse; table-layout: fixed; width: 100%; }
          thead { display: table-header-group; }
          th, td { border: 1px solid #d1d5db; padding: 6px; text-align: left; vertical-align: top; overflow-wrap: anywhere; }
          th { background: #f3f4f6; font-weight: 700; }
          .notes { margin-top: 14px; }
          .signoff { border-top: 1px solid #d1d5db; display: grid; grid-template-columns: 1fr 1fr; gap: 16px; margin-top: 22px; padding-top: 12px; }
          .signoff p { margin: 3px 0; overflow-wrap: anywhere; }
          @media screen {
            body { background: #e5e7eb; padding: 16px 0; }
            .report { background: #fff; box-shadow: 0 2px 12px #0002; margin: 0 auto; max-width: 210mm; min-height: 297mm; }
          }
          @media print {
            html, body { width: 100%; }
            .report { margin: 0; max-width: none; }
          }
        </style>
      </head>
      <body>
        <main class="report">
          <header class="hospital-header">
            <h1>Hospital Management System</h1>
            <p>Laboratory Result Report</p>
            <p class="request-number">Request ${escapeHtml(request.id)}</p>
          </header>
          <section class="details">
            <div>
              <h2>Patient details</h2>
              <p><strong>Patient:</strong> ${escapeHtml(request.patientName)}</p>
              <p><strong>Patient ID:</strong> ${escapeHtml(request.patientId)}</p>
              <p><strong>Date of birth:</strong> ${escapeHtml(request.patientDob)}</p>
              <p><strong>Gender:</strong> ${escapeHtml(request.patientGender)}</p>
              <p><strong>Phone:</strong> ${escapeHtml(request.patientPhone)}</p>
            </div>
            <div>
              <h2>Request details</h2>
              ${requestDetails
                .map(
                  ([label, value]) =>
                    `<p><strong>${escapeHtml(label)}:</strong> ${escapeHtml(value)}</p>`,
                )
                .join("")}
            </div>
          </section>
          <section class="timestamps">
            <p><strong>Requested:</strong><br>${escapeHtml(formatTimestamp(request.createdAt))}</p>
            <p><strong>Work started:</strong><br>${escapeHtml(formatTimestamp(request.startedAt))}</p>
            <p><strong>Finalized:</strong><br>${escapeHtml(formatTimestamp(request.completedAt))}</p>
          </section>
          ${requestNotes}
          <section>
            <h2>Test results</h2>
            ${testSections || "<p>No tests recorded.</p>"}
          </section>
          ${finalNotes}
          <section class="signoff">
            <div><p><strong>Finalizing staff</strong></p><p>${escapeHtml(request.completedBy ?? "—")}</p></div>
            <div><p><strong>Result entered by</strong></p><p>${escapeHtml(resultEnteredBy.join(", ") || "—")}</p></div>
          </section>
        </main>
      </body>
    </html>`;
}

export function printLabReport(request: LabRequestDto) {
  const printWindow = window.open(
    "",
    "_blank",
    "popup,width=900,height=1200",
  );
  if (!printWindow) {
    throw new Error("Allow pop-ups for this site to print the laboratory report.");
  }

  printWindow.opener = null;
  printWindow.document.open();
  printWindow.document.write(renderLabReport(request));
  printWindow.document.close();
  printWindow.focus();
  printWindow.print();
}
