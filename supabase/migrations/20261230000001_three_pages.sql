-- Tailored resumes may run to 3 pages (Saran, 2026-12-11); the old check refused anything over 2.
alter table tailored_resumes drop constraint if exists tailored_resumes_two_pages;
alter table tailored_resumes add constraint tailored_resumes_three_pages check (page_count is null or page_count <= 3);
