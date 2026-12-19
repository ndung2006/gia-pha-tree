import { readFileSync } from 'node:fs';
import { motherConfirmNote, motherConfirmRows } from '../src/utils/motherProposal.ts';
let pass=0; const ok=(c,m)=>{if(!c) throw new Error(m); pass++;};
const child={id:'D6_001',ho_ten:'CON A',id_me:''}; const child2={id:'D6_002',ho_ten:'CON B',id_me:'D5_006_V2'}; const mother={id:'D5_006_V2',ho_ten:'ME'};
const rows=motherConfirmRows([{child,motherId:mother.id},{child:child2,motherId:''}]);
ok(rows[0].id_me===mother.id,'gan ngay');
ok(rows[1].id_me==='','go ngay');
const note=motherConfirmNote(mother,[{child,motherId:mother.id},{child:child2,motherId:''}],'Nguyen Van X');
ok(note.includes('Thành viên xác nhận thông tin'),'note xac nhan');
ok(note.includes('Người xác nhận: Nguyen Van X'),'note nguoi xac nhan');
ok(!note.includes('Chờ Admin'),'khong cho admin');
// Lệnh 021 lần 3: nút của Thành viên phải ghi qua API set-child-mother,
// không qua adminUpdateMembers (save chỉ nhận Admin).
const app=readFileSync('src/App.tsx','utf8');
const block=app.slice(app.indexOf('onConfirmChildMother='), app.indexOf('onConfirmChildMother=')+600);
ok(block.includes('store.memberSetChildMother(') && !block.includes('adminUpdateMembers'),'nut thanh vien goi memberSetChildMother');
const schema=readFileSync('server/schema.sql','utf8');
const fn=schema.slice(schema.indexOf('create or replace function public.set_child_mother'));
ok(fn.includes("v_role not in ('admin', 'member')"),'set_child_mother kiem vai tro p_role');
ok(!fn.includes('auth.jwt'),'schema khong phu thuoc auth Supabase');
const store=readFileSync('src/hooks/useGenealogyStore.ts','utf8');
ok(store.includes("api.post<{ rows: any[] }>('/api/members/set-child-mother'"),'store goi API set-child-mother');
console.log(`test-chon-con-me: ${pass}/${pass} PASS`);
