#!/usr/bin/env python3
"""Generate the demo sample corpus: 2 PDFs, 1 DOCX, 1 Markdown, 1 plain text.

The text lives here so the sample files can be rebuilt byte-for-byte:
    python3 scripts/build-samples.py
No third-party Python packages are needed.
"""

import os
import zipfile

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "sample-corpus")

# ----------------------------------------------------------------------------
# Document text. ("h1" | "h2" | "p", text)
# ----------------------------------------------------------------------------

MSA = [
    ("h1", "MASTER SERVICES AGREEMENT"),
    ("p", "This Master Services Agreement (the \"Agreement\") is entered into as of 14 January 2026 (the \"Effective Date\") by and between Northwind Analytics, Inc., a Delaware corporation (\"Supplier\"), and Cedar Point Legal Group LLP, a Delaware limited liability partnership (\"Client\")."),
    ("h2", "1. Definitions"),
    ("p", "1.1 \"Services\" means the analytics, reporting and related professional services described in one or more statements of work executed under this Agreement."),
    ("p", "1.2 \"Confidential Information\" has the meaning given in Section 5.1, and in the Mutual Non-Disclosure Agreement between the parties dated 14 January 2026."),
    ("p", "1.3 \"Deliverable\" means any report, dataset, model output or other work product that Supplier delivers to Client under a statement of work."),
    ("h2", "2. Services and Statements of Work"),
    ("p", "2.1 Supplier shall perform the Services in accordance with each statement of work. A statement of work is effective only when signed by an authorised representative of each party."),
    ("p", "2.2 If a statement of work conflicts with this Agreement, this Agreement controls, unless the statement of work expressly states that it amends a named section of this Agreement."),
    ("p", "2.3 Supplier shall provide the Services with reasonable skill and care and in material compliance with applicable law."),
    ("h2", "3. Fees and Payment"),
    ("p", "3.1 Client shall pay the fees set out in each statement of work. Invoices are due within thirty (30) days of the invoice date."),
    ("p", "3.2 Late amounts accrue interest at one percent (1%) per month or the maximum rate permitted by law, whichever is lower."),
    ("p", "3.3 Fees are exclusive of taxes. Client shall pay applicable sales, use and value added taxes, except taxes on Supplier's net income."),
    ("h2", "4. Client Obligations"),
    ("p", "4.1 Client shall provide timely access to the systems, data and personnel reasonably required for Supplier to perform the Services."),
    ("p", "4.2 Client represents that it holds all rights and consents necessary for Supplier to process the data that Client provides under this Agreement."),
    ("h2", "5. Confidentiality"),
    ("p", "5.1 \"Confidential Information\" means non-public information disclosed by one party to the other that is marked confidential or that a reasonable recipient would understand to be confidential, including client matter data, pricing, and security information."),
    ("p", "5.2 The receiving party shall use Confidential Information only to perform this Agreement, shall protect it with at least reasonable care, and shall disclose it only to personnel and advisers who need to know it and are bound by equivalent obligations."),
    ("p", "5.3 Confidentiality obligations survive for five (5) years after termination of this Agreement, except for trade secrets, which remain protected for so long as they remain trade secrets."),
    ("h2", "6. Intellectual Property"),
    ("p", "6.1 Supplier retains all rights in its pre-existing tools, methods and models. Client retains all rights in its data and in Client materials."),
    ("p", "6.2 Subject to payment of the applicable fees, Supplier assigns to Client all rights in each Deliverable, excluding Supplier's pre-existing materials embedded in it. Supplier grants Client a perpetual licence to use those embedded materials as part of the Deliverable."),
    ("h2", "7. Data Protection"),
    ("p", "7.1 Each party shall comply with the data protection laws that apply to it. Supplier shall maintain a written security programme with administrative, technical and physical safeguards appropriate to the sensitivity of the data."),
    ("p", "7.2 Supplier shall notify Client without undue delay, and in any event within seventy-two (72) hours, after confirming a personal data breach affecting Client data."),
    ("h2", "8. Term and Termination"),
    ("p", "8.1 Initial Term. This Agreement begins on the Effective Date and continues for twenty-four (24) months (the \"Initial Term\"). It renews automatically for successive twelve (12) month periods unless either party gives written notice of non-renewal at least sixty (60) days before the end of the then-current term."),
    ("p", "8.2 Termination for Convenience. Either party may terminate this Agreement for convenience upon sixty (60) days' prior written notice to the other party, effective at the end of the then-current term. Notice under this Section 8.2 must be given in accordance with Section 12.4."),
    ("p", "8.3 Termination for Cause. Either party may terminate this Agreement for material breach if the breaching party fails to cure the breach within thirty (30) days after written notice describing the breach. Either party may terminate immediately if the other party becomes insolvent, makes a general assignment for the benefit of creditors, or ceases to conduct business."),
    ("p", "8.4 Effect of Termination. On termination, Client shall pay all fees accrued through the effective date, and each party shall return or destroy the other party's Confidential Information within thirty (30) days after a written request. Sections 5, 6, 9, 10, 11 and 12 survive termination."),
    ("h2", "9. Warranties and Disclaimers"),
    ("p", "9.1 Supplier warrants that the Services will be performed in a professional and workmanlike manner and that the Deliverables will materially conform to the applicable statement of work for thirty (30) days after delivery."),
    ("p", "9.2 EXCEPT AS EXPRESSLY STATED IN THIS AGREEMENT, SUPPLIER DISCLAIMS ALL OTHER WARRANTIES, INCLUDING THE IMPLIED WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NON-INFRINGEMENT."),
    ("h2", "10. Limitation of Liability"),
    ("p", "10.1 Except as stated in Section 10.2, neither party is liable for indirect, incidental, special, consequential or punitive damages, or for lost profits or lost revenue, even if advised of the possibility."),
    ("p", "10.2 Except for breaches of Section 5 (Confidentiality), indemnification obligations under Section 11, and Client's payment obligations, each party's total aggregate liability under this Agreement is limited to the fees paid or payable by Client in the twelve (12) months preceding the event giving rise to the claim."),
    ("h2", "11. Indemnification"),
    ("p", "11.1 Supplier shall defend and indemnify Client against third-party claims that a Deliverable infringes a patent, copyright or trade secret, and shall pay resulting damages finally awarded or agreed in settlement."),
    ("p", "11.2 Client shall defend and indemnify Supplier against third-party claims arising from Client data or from Client's instructions to Supplier."),
    ("h2", "12. General"),
    ("p", "12.1 Governing Law. This Agreement is governed by the laws of the State of Delaware, without regard to its conflict of laws rules. The parties submit to the exclusive jurisdiction of the state and federal courts located in New Castle County, Delaware."),
    ("p", "12.2 Assignment. Neither party may assign this Agreement without the other party's prior written consent, except to a successor in a merger or sale of substantially all assets, provided the successor assumes all obligations."),
    ("p", "12.3 Entire Agreement. This Agreement, together with its statements of work and the Mutual Non-Disclosure Agreement dated 14 January 2026, is the entire agreement between the parties and supersedes all prior proposals and understandings."),
    ("p", "12.4 Notices. Any notice under this Agreement must be in writing and delivered by hand, by certified mail with return receipt, or by email with written confirmation of receipt, to the addresses in Exhibit A. Notice is effective on receipt. Email alone is not sufficient for notice under Section 8.3."),
    ("p", "12.5 Severability. If a provision is held unenforceable, the remaining provisions stay in effect and the unenforceable provision is modified to the minimum extent necessary."),
    ("p", "12.6 Amendment. No amendment to this Agreement is effective unless it is in writing, identifies the section amended, and is signed by an authorised representative of each party."),
    ("h1", "EXHIBIT A - NOTICE ADDRESSES"),
    ("p", "Supplier: Northwind Analytics, Inc., 400 Market Street, Suite 1200, Wilmington, DE 19801, Attention: General Counsel, legal@northwind.example."),
    ("p", "Client: Cedar Point Legal Group LLP, 88 Harbour Drive, Suite 900, Wilmington, DE 19801, Attention: Managing Partner, notices@cedarpoint.example."),
]

NDA = [
    ("h1", "MUTUAL NON-DISCLOSURE AGREEMENT"),
    ("p", "This Mutual Non-Disclosure Agreement (the \"Agreement\") is made on 14 January 2026 between Cedar Point Legal Group LLP (\"Cedar Point\") and Northwind Analytics, Inc. (\"Northwind\"). Each is a \"Disclosing Party\" when it discloses information and a \"Receiving Party\" when it receives information."),
    ("h2", "1. Purpose"),
    ("p", "The parties wish to explore a potential analytics engagement (the \"Purpose\"). Each party may disclose confidential information to the other only for the Purpose."),
    ("h2", "2. Confidential Information"),
    ("p", "2.1 \"Confidential Information\" means any non-public information disclosed by a Disclosing Party, in any form, that is marked confidential or that a reasonable person would understand to be confidential, including client matter files, matter budgets, personnel data, source code, and security assessments."),
    ("p", "2.2 Confidential Information includes the existence and terms of this Agreement and of any related statement of work."),
    ("h2", "3. Obligations of the Receiving Party"),
    ("p", "3.1 The Receiving Party shall use Confidential Information only for the Purpose, shall protect it with at least the care it uses for its own confidential information and never less than reasonable care, and shall not disclose it to any third party except as permitted in Section 3.2."),
    ("p", "3.2 The Receiving Party may disclose Confidential Information to its employees, professional advisers and contractors who need to know it for the Purpose and who are bound by confidentiality obligations at least as protective as this Agreement."),
    ("p", "3.3 The Receiving Party shall notify the Disclosing Party promptly after it learns of any unauthorised use or disclosure."),
    ("h2", "4. Exclusions"),
    ("p", "4.1 Confidential Information does not include information that: (a) is or becomes public through no breach of this Agreement; (b) the Receiving Party lawfully held before disclosure without a duty of confidence; (c) the Receiving Party receives from a third party without a duty of confidence; or (d) the Receiving Party develops independently without use of the Confidential Information."),
    ("p", "4.2 The Receiving Party may disclose Confidential Information if required by law, regulation or court order, provided it gives the Disclosing Party prompt written notice where lawful and reasonably cooperates in any effort to limit the disclosure."),
    ("h2", "5. Term"),
    ("p", "5.1 This Agreement begins on the date above and continues for three (3) years (the \"Term\")."),
    ("p", "5.2 The confidentiality obligations survive for five (5) years after the end of the Term, except for trade secrets, which remain protected for so long as they remain trade secrets."),
    ("h2", "6. Termination"),
    ("p", "6.1 Either party may terminate this Agreement at any time on thirty (30) days' prior written notice to the other party."),
    ("p", "6.2 Termination does not relieve either party of its obligations concerning Confidential Information disclosed before termination."),
    ("p", "6.3 On termination, or on an earlier written request, the Receiving Party shall return or destroy all Confidential Information of the Disclosing Party within fifteen (15) days, and shall certify destruction in writing if requested. The Receiving Party may keep one archival copy only where required by law or professional record-keeping rules."),
    ("h2", "7. Remedies"),
    ("p", "7.1 The parties agree that a breach of this Agreement may cause irreparable harm for which damages are an inadequate remedy, and that the Disclosing Party may seek injunctive relief in addition to any other remedy."),
    ("h2", "8. Governing Law"),
    ("p", "8.1 This Agreement is governed by the laws of the State of Delaware. The parties submit to the exclusive jurisdiction of the state and federal courts located in New Castle County, Delaware."),
    ("h2", "9. Miscellaneous"),
    ("p", "9.1 No licence to any intellectual property is granted by this Agreement. No obligation is created except as stated in this Agreement."),
    ("p", "9.2 Neither party may assign this Agreement without the other party's prior written consent, except to a successor in a merger or sale of substantially all assets."),
    ("p", "9.3 This Agreement is the entire agreement of the parties concerning confidentiality of the Purpose and supersedes earlier confidentiality discussions."),
]

LEASE = [
    ("h1", "COMMERCIAL OFFICE LEASE"),
    ("p", "This Office Lease (the \"Lease\") is dated 3 November 2026 between Harbour Gate Properties LLC, a New York limited liability company (\"Landlord\"), and Cedar Point Legal Group LLP, a Delaware limited liability partnership (\"Tenant\")."),
    ("h2", "1. Premises"),
    ("p", "1.1 Landlord leases to Tenant approximately 12,400 rentable square feet on the fourth floor of the building at 88 Harbour Drive, Wilmington, Delaware (the \"Premises\"), as shown on Schedule A."),
    ("p", "1.2 Tenant may use the Premises only for general office purposes and related professional services, and for no other purpose without Landlord's prior written consent."),
    ("h2", "2. Term"),
    ("p", "2.1 The term of this Lease is five (5) years, beginning on 1 March 2027 (the \"Commencement Date\") and ending on 28 February 2032, unless terminated earlier under this Lease."),
    ("p", "2.2 Tenant has no option to extend the term unless the parties sign a written extension. Any extension must be agreed at least nine (9) months before the end of the term."),
    ("h2", "3. Base Rent"),
    ("p", "3.1 Base Rent is $31.00 per rentable square foot per year, payable monthly in advance, for a first-year annual Base Rent of $384,400. Base Rent increases by three percent (3%) on each anniversary of the Commencement Date."),
    ("p", "3.2 Rent is due on the first day of each month. Late payment carries a charge of five percent (5%) of the overdue amount if not paid within five (5) business days."),
    ("h2", "4. Operating Expenses"),
    ("p", "4.1 Tenant shall pay its proportionate share of operating expenses, real estate taxes and insurance for the building, based on the ratio of the Premises area to the total rentable area of the building."),
    ("p", "4.2 Landlord shall provide an annual reconciliation of operating expenses within one hundred twenty (120) days after the end of each calendar year. Tenant may audit the reconciliation once per year on thirty (30) days' notice."),
    ("h2", "5. Security Deposit"),
    ("p", "5.1 Tenant shall deposit $96,100 with Landlord as security for performance. Landlord shall return the deposit, less lawful deductions, within thirty (30) days after the end of the term and delivery of possession."),
    ("h2", "6. Maintenance and Repairs"),
    ("p", "6.1 Landlord shall maintain the building structure, roof, common areas and building systems in good working order."),
    ("p", "6.2 Tenant shall maintain the Premises in good condition, ordinary wear and tear excepted, and shall promptly report any condition that could damage the building."),
    ("h2", "7. Alterations"),
    ("p", "7.1 Tenant shall not make structural alterations without Landlord's prior written consent. Non-structural alterations costing less than $25,000 in aggregate in any twelve-month period require only written notice."),
    ("h2", "8. Insurance"),
    ("p", "8.1 Tenant shall maintain commercial general liability insurance of at least $2,000,000 per occurrence and $4,000,000 in aggregate, and shall name Landlord as an additional insured."),
    ("p", "8.2 Landlord shall insure the building against fire and other risks on a standard all-risk basis."),
    ("h2", "9. Default and Remedies"),
    ("p", "9.1 Tenant is in default if it fails to pay rent within ten (10) days after written notice, or fails to perform any other obligation within thirty (30) days after written notice describing the failure."),
    ("p", "9.2 On default, Landlord may terminate this Lease, re-enter the Premises and recover damages, including unpaid rent and the cost of reletting."),
    ("h2", "10. Early Termination and Surrender"),
    ("p", "10.1 Tenant may terminate this Lease effective at the end of the thirty-sixth (36th) full calendar month of the term, on nine (9) months' prior written notice to Landlord, provided Tenant pays a termination fee equal to six (6) months of Base Rent then in effect."),
    ("p", "10.2 If Tenant remains in possession after the end of the term without Landlord's written consent, the holdover rent is one hundred fifty percent (150%) of the Base Rent in effect at the end of the term, prorated for each day of holdover."),
    ("p", "10.3 On surrender, Tenant shall remove its trade fixtures and personal property and shall restore the Premises to the condition required by Section 7, ordinary wear and tear excepted."),
    ("h2", "11. Assignment and Subletting"),
    ("p", "11.1 Tenant shall not assign this Lease or sublet the Premises without Landlord's prior written consent, which Landlord shall not unreasonably withhold, condition or delay."),
    ("p", "11.2 A transfer of a controlling interest in Tenant is an assignment for the purposes of this Section 11."),
    ("h2", "12. Notices"),
    ("p", "12.1 Any notice under this Lease must be in writing and delivered by hand, by nationally recognised overnight courier, or by certified mail, return receipt requested. Email is not effective notice under this Lease."),
    ("p", "12.2 Notice to Landlord is effective on receipt at Harbour Gate Properties LLC, 200 Water Street, New York, NY 10038, Attention: Asset Manager. Notice to Tenant is effective on receipt at the Premises, Attention: Managing Partner."),
    ("h2", "13. Governing Law"),
    ("p", "13.1 This Lease is governed by the laws of the State of New York, without regard to conflict of laws rules. The parties submit to the exclusive jurisdiction of the courts located in New York County, New York."),
]

STATUTE = [
    ("h1", "MODEL CONSUMER DATA PROTECTION ACT (2026)"),
    ("h2", "SELECTED SECTIONS - REPRINTED FOR DEMONSTRATION"),
    ("p", "Note: this excerpt is drafted for the legal-pack demo corpus. It is illustrative text, not the law of any jurisdiction, and not legal advice."),
    ("h2", "Section 1. Definitions"),
    ("p", "1.1 \"Controller\" means a person that determines the purposes and means of processing personal data."),
    ("p", "1.2 \"Personal data\" means information that identifies or could reasonably be linked to an identified or identifiable consumer."),
    ("p", "1.3 \"Breach of security\" means unauthorised acquisition of personal data that compromises the security, confidentiality or integrity of the data."),
    ("h2", "Section 4. Notice of Breach of Security"),
    ("p", "4.1 A controller shall notify the Attorney General of a breach of security as soon as practicable and not later than thirty (30) days after discovery, and shall notify each affected consumer without unreasonable delay."),
    ("p", "4.2 The notice shall describe the nature of the breach, the categories of personal data affected, the approximate number of consumers affected, and the steps the controller has taken or will take to remedy the breach."),
    ("p", "4.3 A controller is not required to notify consumers if, after an investigation, the controller reasonably determines that the breach does not create a material risk of harm to consumers. The controller shall document that determination and provide it to the Attorney General on request."),
    ("h2", "Section 7. Consumer Right to Delete"),
    ("p", "7.1 A consumer may request deletion of personal data collected from the consumer. A controller shall respond to a verifiable request within forty-five (45) days, and may extend that period once by an additional forty-five (45) days where reasonably necessary, with notice to the consumer."),
    ("p", "7.2 A controller shall delete the personal data and shall direct its processors to delete the data, unless retention is required for a legal obligation, for security incident investigation, or to complete a transaction requested by the consumer."),
    ("h2", "Section 9. Enforcement and Cure"),
    ("p", "9.1 The Attorney General may bring an action for a violation of this Act and may seek civil penalties of up to $7,500 for each violation."),
    ("p", "9.2 Before bringing an action, the Attorney General shall give the controller written notice of the alleged violation. The controller has thirty (30) days to cure the violation and provide a written statement describing the cure. If the cure is complete, the Attorney General shall not bring an action for that violation."),
    ("h2", "Section 12. Private Right of Action"),
    ("p", "12.1 A consumer may bring a civil action for a violation of Section 4 only after the Attorney General has commenced an action for the same violation, and only for actual damages or statutory damages of $100 to $750 per consumer per incident, whichever is greater."),
    ("p", "12.2 A court may award injunctive relief and reasonable attorney's fees to a prevailing consumer."),
    ("p", "12.3 An action under this Section shall be brought within two (2) years after the consumer knew or should have known of the violation."),
]

AMENDMENT = [
    ("h1", "AMENDMENT NO. 2 TO MASTER SERVICES AGREEMENT"),
    ("p", "This Amendment No. 2 (the \"Amendment\") is dated 2 December 2026 and amends the Master Services Agreement dated 14 January 2026 (the \"MSA\") between Northwind Analytics, Inc. and Cedar Point Legal Group LLP."),
    ("h2", "1. Amendment to Section 8.2"),
    ("p", "1.1 Section 8.2 of the Master Services Agreement (Termination for Convenience) is deleted and replaced as follows: \"Either party may terminate this Agreement for convenience upon ninety (90) days' prior written notice to the other party, effective at the end of the then-current term.\""),
    ("p", "1.2 The reference in Section 8.2 to Section 12.4 (Notices) of the Master Services Agreement remains unchanged."),
    ("h2", "2. Amendment to Section 10.2"),
    ("p", "2.1 Section 10.2 of the Master Services Agreement (Limitation of Liability) is amended by replacing \"twelve (12) months\" with \"twenty-four (24) months\". The cap now equals the fees paid or payable in the twenty-four (24) months preceding the event giving rise to the claim."),
    ("h2", "3. Effect"),
    ("p", "3.1 This Amendment is made under Section 12.6 (Amendment) of the Master Services Agreement. Except as amended here, the Master Services Agreement remains in full force."),
    ("p", "3.2 This Amendment takes effect on 1 January 2027."),
]

# ----------------------------------------------------------------------------
# Minimal PDF writer (Helvetica, paginated, page footer)
# ----------------------------------------------------------------------------

PAGE_W, PAGE_H = 612, 792
LEFT, TOP, BOTTOM = 72, 720, 84


def wrap(text, size):
    width = PAGE_W - 2 * LEFT
    per_char = size * 0.5
    max_chars = int(width / per_char)
    words, lines, line = text.split(), [], ""
    for word in words:
        candidate = (line + " " + word).strip()
        if len(candidate) <= max_chars:
            line = candidate
        else:
            if line:
                lines.append(line)
            line = word
    if line:
        lines.append(line)
    return lines


def paginate(blocks):
    pages, current, y = [], [], TOP
    for kind, text in blocks:
        if kind == "h1":
            size, gap_before, gap_after = 14, 0, 10
        elif kind == "h2":
            size, gap_before, gap_after = 11.5, 10, 4
        else:
            size, gap_before, gap_after = 10.5, 0, 7
        y -= gap_before
        lines = wrap(text, size)
        for line in lines:
            if y < BOTTOM:
                pages.append(current)
                current, y = [], TOP
            current.append((LEFT, y, size, "F2" if kind in ("h1", "h2") else "F1", line))
            y -= size + 4
        y -= gap_after
    if current:
        pages.append(current)
    return pages


def pdf_bytes(blocks):
    pages = paginate(blocks)
    total = len(pages)
    objects = {}

    def esc(s):
        return s.replace("\\", r"\\").replace("(", r"\(").replace(")", r"\)")

    objects[1] = b"<< /Type /Catalog /Pages 2 0 R >>"
    objects[3] = b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>"
    objects[4] = b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>"
    kids = []
    obj_no = 5
    for i, lines in enumerate(pages):
        page_no, content_no = obj_no, obj_no + 1
        kids.append(page_no)
        stream = []
        for x, y, size, font, text in lines:
            stream.append("BT /%s %.1f Tf %.1f %.1f Td (%s) Tj ET" % (font, size, x, y, esc(text)))
        stream.append("BT /F1 8 Tf %.1f 54 Td (Page %d of %d) Tj ET" % (LEFT, i + 1, total))
        body = "\n".join(stream).encode("latin-1")
        objects[content_no] = b"<< /Length %d >>\nstream\n" % len(body) + body + b"\nendstream"
        objects[page_no] = (
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] "
            b"/Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents %d 0 R >>" % content_no
        )
        obj_no += 2
    objects[2] = ("<< /Type /Pages /Count %d /Kids [%s] >>" % (
        total, " ".join("%d 0 R" % k for k in kids))).encode()

    out = bytearray(b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n")
    offsets = {}
    for n in sorted(objects):
        offsets[n] = len(out)
        out += ("%d 0 obj\n" % n).encode() + objects[n] + b"\nendobj\n"
    xref_at = len(out)
    out += ("xref\n0 %d\n" % (max(objects) + 1)).encode()
    out += b"0000000000 65535 f \n"
    for n in range(1, max(objects) + 1):
        out += ("%010d 00000 n \n" % offsets[n]).encode()
    out += ("trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n" % (
        max(objects) + 1, xref_at)).encode()
    return bytes(out)


# ----------------------------------------------------------------------------
# Minimal DOCX writer (headings + paragraphs, no page model)
# ----------------------------------------------------------------------------

W_NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'


def docx_paragraph(text, style=None):
    ppr = '<w:pPr><w:pStyle w:val="%s"/></w:pPr>' % style if style else ""
    return '<w:p>%s<w:r><w:t xml:space="preserve">%s</w:t></w:r></w:p>' % (
        ppr, text.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;"))


def docx_bytes(blocks):
    body = []
    for kind, text in blocks:
        if kind == "h1":
            body.append(docx_paragraph(text, "Heading1"))
        elif kind == "h2":
            body.append(docx_paragraph(text, "Heading2"))
        else:
            body.append(docx_paragraph(text))
    document = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
                '<w:document %s><w:body>%s<w:sectPr><w:pgSz w:w="12240" w:h="15840"/>'
                '<w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/>'
                '</w:sectPr></w:body></w:document>' % (W_NS, "".join(body)))
    styles = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
              '<w:styles %s>'
              '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>'
              '<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/>'
              '<w:basedOn w:val="Normal"/><w:pPr><w:outlineLvl w:val="0"/></w:pPr>'
              '<w:rPr><w:b/><w:sz w:val="32"/></w:rPr></w:style>'
              '<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/>'
              '<w:basedOn w:val="Normal"/><w:pPr><w:outlineLvl w:val="1"/></w:pPr>'
              '<w:rPr><w:b/><w:sz w:val="26"/></w:rPr></w:style>'
              '</w:styles>' % W_NS)
    content_types = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
                     '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
                     '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
                     '<Default Extension="xml" ContentType="application/xml"/>'
                     '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
                     '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>'
                     '</Types>')
    rels = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
            '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>'
            '</Relationships>')
    doc_rels = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
                '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
                '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>'
                '</Relationships>')
    path = os.path.join(OUT, "02-mutual-nda.docx")
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("[Content_Types].xml", content_types)
        z.writestr("_rels/.rels", rels)
        z.writestr("word/document.xml", document)
        z.writestr("word/_rels/document.xml.rels", doc_rels)
        z.writestr("word/styles.xml", styles)


def markdown(blocks):
    out = []
    for kind, text in blocks:
        if kind == "h1":
            out.append("# " + text)
        elif kind == "h2":
            out.append("## " + text)
        else:
            out.append(text)
        out.append("")
    return "\n".join(out).replace('\\"', '"')


def plain(blocks):
    out = []
    for kind, text in blocks:
        if kind == "h1":
            out.append(text.upper())
        elif kind == "h2":
            out.append(text)
        else:
            out.append(text)
        out.append("")
    return "\n".join(out).replace('\\"', '"')


def main():
    os.makedirs(OUT, exist_ok=True)
    files = {
        "01-master-services-agreement.pdf": pdf_bytes(MSA),
        "03-commercial-office-lease.md": markdown(LEASE).encode(),
        "04-model-consumer-data-protection-act.txt": plain(STATUTE).encode(),
        "05-amendment-no-2-to-msa.pdf": pdf_bytes(AMENDMENT),
    }
    for name, data in files.items():
        with open(os.path.join(OUT, name), "wb") as f:
            f.write(data)
        print("wrote", name, len(data), "bytes")
    docx_bytes(NDA)
    print("wrote 02-mutual-nda.docx")


if __name__ == "__main__":
    main()
