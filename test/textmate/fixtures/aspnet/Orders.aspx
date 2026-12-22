<%@ Page Language="C#" AutoEventWireup="true" CodeBehind="Orders.aspx.cs" Inherits="Shop.Orders" %>
<%@ Register TagPrefix="uc" TagName="Header" Src="~/Controls/Header.ascx" %>
<%-- The orders page: lists the user's orders. --%>
<!DOCTYPE html>
<html>
<head runat="server">
    <title><%: Page.Title %></title>
    <link href="<%= ResolveUrl("~/Content/site.css") %>" rel="stylesheet" />
    <style>
        .total { font-weight: bold; }
    </style>
</head>
<body>
    <form id="form1" runat="server">
        <uc:Header ID="PageHeader" runat="server" />
        <h1>Orders for <%= User.Identity.Name %></h1>
        <% if (Orders.Count == 0) { %>
            <p>No orders yet.</p>
        <% } else { %>
            <ul>
            <% foreach (var order in Orders) { // each order %>
                <li class="<%= order.IsPaid ? "paid" : "open" %>"><%#: Eval("Number") %> &ndash; <%= order.Total.ToString("C") %></li>
            <% } %>
            </ul>
        <% } %>
        <asp:Label ID="Message" runat="server" Text="<%$ Resources:Strings, Welcome %>" />
        <asp:Button ID="Refresh" runat="server" Text="Refresh" OnClick="Refresh_Click" />
    </form>
    <script>
        document.querySelector("form").addEventListener("submit", () => console.log("sent"));
    </script>
    <script runat="server">
        protected void Refresh_Click(object sender, EventArgs e)
        {
            Message.Text = "Refreshed at " + DateTime.Now;
        }
    </script>
</body>
</html>
