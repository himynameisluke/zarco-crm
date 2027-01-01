import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { RefreshCw } from "lucide-react";

import { ConfirmButton } from "@/components/kit/confirm-button";
import { Page } from "@/components/kit/page";
import { Topbar } from "@/components/nav/topbar";
import { ContractForm } from "@/components/renewals/contract-form";
import { formVersion } from "@/lib/forms";
import { idParam } from "@/lib/ids";
import { getContract } from "@/lib/renewals/queries";
import { requireCurrentWorkspace } from "@/lib/workspace/current";
import { getWorkspaceMembers } from "@/lib/workspace/members";

import { deleteContract, updateContract } from "../../actions";

export const metadata: Metadata = { title: "Edit contract" };

export default async function EditContractPage({ params }: { params: Promise<{ id: string }> }) {
  const workspace = await requireCurrentWorkspace();
  const id = idParam((await params).id);
  const [found, members] = await Promise.all([getContract(workspace.id, id), getWorkspaceMembers(workspace.id)]);
  if (!found) notFound();
  const { contract, company, sourceDeal } = found;

  return (
    <>
      <Topbar
        crumbs={[
          { icon: RefreshCw, label: "Renewals", href: "/renewals" },
          { label: contract.name, href: `/renewals/${id}` },
          { label: "Edit" },
        ]}
        actions={
          <ConfirmButton
            action={deleteContract.bind(null, id)}
            title={`Delete ${contract.name}?`}
            description="The contract and the record of its past terms go. Its company, its deals and their timelines stay. If it has simply ended, mark it as lapsed instead, so that it stays in the history."
            confirmLabel="Delete contract"
            className="btn btn-ghost pointer-coarse:h-10"
          >
            Delete
          </ConfirmButton>
        }
      />
      <Page width="narrow">
        <ContractForm
          action={updateContract.bind(null, id, formVersion(contract.updatedAt))}
          defaults={{
            ...contract,
            organization: company ? { id: company.id, label: company.name } : null,
            deal: sourceDeal ? { id: sourceDeal.id, label: sourceDeal.name } : null,
          }}
          members={members}
          submitLabel="Save changes"
          cancelHref={`/renewals/${id}`}
        />
      </Page>
    </>
  );
}
