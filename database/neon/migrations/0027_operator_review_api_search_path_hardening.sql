-- Batch 208: pin security-definer operator-review RPC search paths.
-- The application API role may execute only the reviewed RPCs; public/worker grants remain revoked.
begin;

alter function executive_visuals.open_video_transformation_submission_operator_review_v1(uuid,uuid,text,text,text,text,text,text)
 set search_path=pg_catalog,executive_visuals,pg_temp;
alter function executive_visuals.decide_video_transformation_submission_operator_review_v1(uuid,uuid,text,text,text,text)
 set search_path=pg_catalog,executive_visuals,pg_temp;
alter function executive_visuals.list_video_transformation_submission_operator_reviews_v1(text,integer)
 set search_path=pg_catalog,executive_visuals,pg_temp;

commit;
