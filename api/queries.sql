-- SkillMatch – example queries for the database presentation

-- Q1. The approved team of a project (who, which role, hours, reason for a change, approved by)
SELECT p.Name AS Project, r.Title AS Role, e.Name AS Employee, a.WeeklyHours AS Hours,
       COALESCE(a.ChangeReason, '(best AI match)') AS ChangeReason, u.Username AS ApprovedBy
FROM Assignment a
JOIN ProjectRole r ON r.RoleID = a.RoleID
JOIN Project p     ON p.ProjectID = r.ProjectID
JOIN Employee e    ON e.EmployeeID = a.EmployeeID
JOIN "User" u      ON u.UserID = a.ApprovedBy
WHERE p.Name = 'Berlin Logistics Platform' AND a.Status = 'approved';

-- Q2. Weekly hours on 15 Feb 2027: other work + project work (rule BR-01: max 40)
SELECT e.Name, e.BaseWeeklyHours AS OtherWork,
       COALESCE(SUM(a.WeeklyHours), 0) AS ProjectHours,
       e.BaseWeeklyHours + COALESCE(SUM(a.WeeklyHours), 0) AS Total,
       40 - (e.BaseWeeklyHours + COALESCE(SUM(a.WeeklyHours), 0)) AS FreeHours
FROM Employee e
LEFT JOIN (Assignment a
           JOIN ProjectRole r ON r.RoleID = a.RoleID
           JOIN Project p     ON p.ProjectID = r.ProjectID
                             AND '2027-02-15' BETWEEN p.StartDate AND p.EndDate)
       ON a.EmployeeID = e.EmployeeID AND a.Status = 'approved'
GROUP BY e.EmployeeID
ORDER BY Total DESC
LIMIT 8;

-- Q3. Rules first: check every data engineer against the role "Data engineer with German"
--     (needed skills and levels, 40-hour limit, leave, contract end)
WITH role AS (
  SELECT r.RoleID, p.StartDate, p.EndDate, p.WeeklyHours FROM ProjectRole r JOIN Project p ON p.ProjectID = r.ProjectID
  WHERE r.Title = 'Data engineer with German'),
skills_ok AS (
  SELECT e.EmployeeID FROM Employee e, role
  WHERE NOT EXISTS (SELECT 1 FROM RoleRequirement q
                    JOIN LevelRank need ON need.Level = q.MinLevel
                    WHERE q.RoleID = role.RoleID
                      AND NOT EXISTS (SELECT 1 FROM EmployeeSkill es JOIN LevelRank have ON have.Level = es.Level
                                      WHERE es.EmployeeID = e.EmployeeID AND es.SkillID = q.SkillID AND have.Rank >= need.Rank)))
SELECT e.Name,
       CASE WHEN e.EmployeeID IN (SELECT EmployeeID FROM skills_ok) THEN 'yes' ELSE 'no' END AS SkillsOK,
       e.BaseWeeklyHours + role.WeeklyHours
         + COALESCE((SELECT SUM(a.WeeklyHours) FROM Assignment a JOIN ProjectRole r2 ON r2.RoleID = a.RoleID
                   JOIN Project p2 ON p2.ProjectID = r2.ProjectID
                   WHERE a.EmployeeID = e.EmployeeID AND a.Status = 'approved' AND a.RoleID <> role.RoleID
                     AND p2.StartDate <= role.EndDate AND role.StartDate <= p2.EndDate), 0) AS HoursIfAssigned,
       CASE WHEN EXISTS (SELECT 1 FROM Leave l WHERE l.EmployeeID = e.EmployeeID
                         AND l.StartDate <= role.EndDate AND role.StartDate <= l.EndDate) THEN 'on leave' ELSE 'ok' END AS LeaveCheck,
       CASE WHEN e.ContractEndDate < role.EndDate THEN 'ends early' ELSE 'ok' END AS ContractCheck
FROM Employee e, role
WHERE EXISTS (SELECT 1 FROM EmployeeSkill es JOIN Skill s ON s.SkillID = es.SkillID
              WHERE es.EmployeeID = e.EmployeeID AND s.SkillName = 'Data engineering')
ORDER BY SkillsOK DESC, HoursIfAssigned;

-- Q4. Skill gap report (FR-16): what projects need, and how many employees have it
SELECT s.SkillName, s.SkillType, q.MinLevel, COUNT(DISTINCT q.RoleID) AS TimesNeeded,
       (SELECT COUNT(*) FROM EmployeeSkill es JOIN LevelRank have ON have.Level = es.Level
        WHERE es.SkillID = q.SkillID AND have.Rank >= need.Rank) AS EmployeesWhoHaveIt
FROM RoleRequirement q
JOIN Skill s ON s.SkillID = q.SkillID
JOIN LevelRank need ON need.Level = q.MinLevel
GROUP BY q.SkillID, s.SkillName, s.SkillType, q.MinLevel, need.Rank
ORDER BY EmployeesWhoHaveIt;

-- Q5. AI suggestions for one role and the manager's decision
SELECT r.Title AS Role, e.Name AS Suggested, sg.Score,
       CASE WHEN a.AssignmentID IS NOT NULL THEN 'chosen' ELSE '' END AS Decision
FROM Suggestion sg
JOIN ProjectRole r ON r.RoleID = sg.RoleID
JOIN Project p     ON p.ProjectID = r.ProjectID
JOIN Employee e    ON e.EmployeeID = sg.EmployeeID
LEFT JOIN Assignment a ON a.RoleID = sg.RoleID AND a.EmployeeID = sg.EmployeeID AND a.Status = 'approved'
WHERE p.Name = 'Berlin Logistics Platform'
ORDER BY r.RoleID, sg.Score DESC;

-- Q6. OBJ-04: how many AI suggestions were approved without change? (target: at least 70%)
SELECT COUNT(*) AS Decisions,
       SUM(CASE WHEN ChangeReason IS NULL THEN 1 ELSE 0 END) AS WithoutChange,
       ROUND(100.0 * SUM(CASE WHEN ChangeReason IS NULL THEN 1 ELSE 0 END) / COUNT(*), 0) AS Percent
FROM Assignment WHERE Status = 'approved';
