const form=document.getElementById("retentionDraftForm");
if(form){
  const templates={
    seasonal:"Merry Christmas from EMB Sparkly! Thank you for being part of our community. Wishing you a beautiful festive season. Explore our latest styles at https://embsparkly.com/",
    comeback:"Hi {first_name}, we've missed you at EMB Sparkly! Take a look at our latest styles and see what's new: https://embsparkly.com/ Reply STOP to opt out.",
    new_arrivals:"New arrivals are here at EMB Sparkly! Discover fresh styles selected for you: https://embsparkly.com/ Reply STOP to opt out.",
    birthday:"Happy birthday, {first_name}! Everyone at EMB Sparkly wishes you a wonderful year ahead. Thank you for being part of our community."
  };
  let drafts=[];
  const message=form.elements.message;
  const count=document.getElementById("retentionCharCount");
  const queue=document.getElementById("retentionApprovalQueue");
  const updateCount=()=>{if(count)count.textContent=String(message.value.length);};
  const render=()=>{
    queue.replaceChildren();
    if(!drafts.length){
      const empty=document.createElement("div");empty.className="detail-empty";
      const strong=document.createElement("strong");strong.textContent="No drafts yet";
      const p=document.createElement("p");p.textContent="Prepared messages will appear here for review.";
      empty.append(strong,p);queue.append(empty);
    }
    drafts.forEach(draft=>{
      const card=document.createElement("article");card.className="retention-draft";
      const top=document.createElement("div");top.className="retention-draft-top";
      const info=document.createElement("div");
      const title=document.createElement("h4");title.textContent=draft.campaign;
      const meta=document.createElement("div");meta.className="retention-draft-meta";
      meta.textContent=draft.purpose.replaceAll("_"," ")+" · "+draft.audience.replaceAll("_"," ")+" · "+draft.created;
      info.append(title,meta);
      const status=document.createElement("span");status.className="retention-draft-status"+(draft.status==="Approved"?" approved":draft.status==="Rejected"?" rejected":"");status.textContent=draft.status;
      top.append(info,status);
      const body=document.createElement("p");body.className="retention-draft-message";body.textContent=draft.message;
      const actions=document.createElement("div");actions.className="retention-draft-actions";
      if(draft.status==="Awaiting review"){
        [["Approve","approve"],["Reject","reject"]].forEach(([label,action])=>{
          const button=document.createElement("button");button.type="button";button.className="button "+(action==="approve"?"button-primary":"button-light");button.textContent=label;
          button.addEventListener("click",()=>{
            draft.status=action==="approve"?"Approved":"Rejected";
            render();
            document.getElementById("retentionFormMessage").textContent=action==="approve"?"Approved in this browser preview only. This does not send an SMS.":"Draft rejected in this browser preview.";
          });
          actions.append(button);
        });
      }else{
        const note=document.createElement("span");note.className="retention-preview-note";note.textContent="Preview status only · no SMS has been sent.";actions.append(note);
      }
      card.append(top,body,actions);queue.append(card);
    });
    const pending=drafts.filter(x=>x.status==="Awaiting review").length;
    document.getElementById("retentionDraftCount").textContent=String(drafts.length);
    document.getElementById("retentionPending").textContent=String(pending);
    document.getElementById("retentionPendingCount").textContent=String(pending);
  };
  message.addEventListener("input",updateCount);
  document.getElementById("retentionTemplateButton")?.addEventListener("click",()=>{
    const purpose=form.elements.purpose.value;
    const suggested=templates[purpose]||"Hello {first_name}, here's the latest from EMB Sparkly: https://embsparkly.com/ Reply STOP to opt out.";
    message.value=suggested;updateCount();
  });
  form.elements.purpose.addEventListener("change",()=>{
    const purpose=form.elements.purpose.value;
    const button=document.getElementById("retentionTemplateButton");
    if(button)button.textContent=templates[purpose]?"Use suggested template":"Insert starter message";
  });
  form.addEventListener("submit",event=>{
    event.preventDefault();
    const values=new FormData(form);
    const campaign=String(values.get("campaign")||"").trim();
    const body=String(values.get("message")||"").trim();
    if(!campaign||!body)return;
    drafts.unshift({id:Date.now(),campaign,purpose:String(values.get("purpose")),audience:String(values.get("audience")),message:body,status:"Awaiting review",created:new Date().toLocaleString()});
    render();form.reset();updateCount();
    document.getElementById("retentionFormMessage").textContent="Draft prepared in this browser preview. It is not stored in Neon and no SMS was sent.";
  });
  render();updateCount();
}
